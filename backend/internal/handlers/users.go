package handlers

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/dof/ums-backend/internal/auth"
	"github.com/dof/ums-backend/internal/config"
	"github.com/dof/ums-backend/internal/email"
	"github.com/dof/ums-backend/internal/worker"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

type ManageUserDTO struct {
	ID                  string    `json:"id"`
	Name                string    `json:"name"`
	Email               string    `json:"email"`
	EmailVerified       bool      `json:"emailVerified"`
	Image               *string   `json:"image,omitempty"`
	Role                string    `json:"role"`
	RoleName            *string   `json:"roleName,omitempty"`
	Banned              bool      `json:"banned"`
	DepartmentID        *string   `json:"departmentId,omitempty"`
	DepartmentName      *string   `json:"departmentName,omitempty"`
	DepartmentShortName *string   `json:"departmentShortName,omitempty"`
	Position            *string   `json:"position,omitempty"`
	Phone               *string   `json:"phone,omitempty"`
	HasPassword         bool      `json:"hasPassword"`
	CreatedAt           time.Time `json:"createdAt"`
}

type ListUsersOutput struct {
	Body []ManageUserDTO `json:"body"`
}

type CreateUserInput struct {
	Body struct {
		Name         string  `json:"name"`
		Email        string  `json:"email"`
		Role         string  `json:"role"`
		DepartmentID string  `json:"departmentId"`
		Position     *string `json:"position,omitempty"`
		Phone        *string `json:"phone,omitempty"`
		Password     *string `json:"password,omitempty"`
	}
}

type UpdateUserInput struct {
	ID   string `path:"id" doc:"User ID"`
	Body struct {
		Name         *string `json:"name,omitempty" doc:"Full name"`
		Email        *string `json:"email,omitempty" format:"email" doc:"User Email (editable if user has not set password)"`
		Role         *string `json:"role,omitempty"`
		DepartmentID *string `json:"departmentId,omitempty"`
		Position     *string `json:"position,omitempty"`
		Phone        *string `json:"phone,omitempty"`
		Banned       *bool   `json:"banned,omitempty"`
	}
}

type SingleUserOutput struct {
	Body ManageUserDTO `json:"body"`
}

// NormalizeOptionalText trims whitespace and converts blank values to nil.
func NormalizeOptionalText(v *string) *string {
	if v == nil {
		return nil
	}
	trimmed := strings.TrimSpace(*v)
	if trimmed == "" {
		return nil
	}
	return &trimmed
}

// ValidateUserUpdateGuard enforces non-empty name updates and prevents self-banning.
func ValidateUserUpdateGuard(callerUserID, targetUserID string, name *string, banned *bool) error {
	if name != nil && strings.TrimSpace(*name) == "" {
		return errors.New("กรุณาระบุชื่อ-นามสกุล")
	}
	if banned != nil && *banned && strings.TrimSpace(callerUserID) != "" && strings.TrimSpace(callerUserID) == strings.TrimSpace(targetUserID) {
		return errors.New("ไม่สามารถระงับบัญชีผู้ใช้งานของตนเองได้")
	}
	return nil
}

func RegisterUserRoutes(api huma.API, pool *pgxpool.Pool, cfg *config.Config, emailService *email.EmailService, taskDistributor ...worker.TaskDistributor) {
	var distributor worker.TaskDistributor
	if len(taskDistributor) > 0 {
		distributor = taskDistributor[0]
	}

	if pool != nil {
		_, _ = pool.Exec(context.Background(), `
			ALTER TABLE "user" ADD COLUMN IF NOT EXISTS position TEXT;
			CREATE OR REPLACE VIEW users AS SELECT * FROM "user";
		`)
	}

	// List Users (Admin / Staff / Finance / Auditor)
	huma.Register(api, huma.Operation{
		OperationID: "listUsers",
		Method:      http.MethodGet,
		Path:        "/api/users",
		Summary:     "List all users with department, position, and status",
		Tags:        []string{"Users"},
		Security: []map[string][]string{
			{"bearerAuth": {}},
		},
	}, func(ctx context.Context, input *struct {
		DepartmentID string `query:"departmentId" doc:"Optional department ID filter"`
	}) (*ListUsersOutput, error) {
		if _, err := auth.RequireRoles(ctx, "admin", "central_staff", "regional_staff", "strategy_finance", "auditor"); err != nil {
			return nil, huma.Error403Forbidden(err.Error())
		}

		if pool == nil {
			return &ListUsersOutput{Body: []ManageUserDTO{}}, nil
		}

		query := `
			SELECT u.id, u.name, u.email, u.email_verified, u.image, u.role, r.name AS role_name, COALESCE(u.banned, FALSE),
			       u.department_id, d.full_name, d.short_name, u.position, u.phone, (a.password IS NOT NULL), u.created_at
			FROM "user" u
			LEFT JOIN "departments" d ON d.id = u.department_id
			LEFT JOIN "account" a ON a.user_id = u.id AND a.provider_id = 'credential'
			LEFT JOIN "roles" r ON r.id = u.role
			WHERE 1=1
		`
		var args []interface{}
		if input.DepartmentID != "" {
			query += " AND u.department_id = $1"
			args = append(args, input.DepartmentID)
		}
		query += " ORDER BY u.created_at DESC"

		rows, err := pool.Query(ctx, query, args...)
		if err != nil {
			return nil, huma.Error500InternalServerError("failed to fetch users")
		}
		defer rows.Close()

		results := make([]ManageUserDTO, 0)
		for rows.Next() {
			var u ManageUserDTO
			if err := rows.Scan(
				&u.ID, &u.Name, &u.Email, &u.EmailVerified, &u.Image, &u.Role, &u.RoleName, &u.Banned,
				&u.DepartmentID, &u.DepartmentName, &u.DepartmentShortName, &u.Position, &u.Phone, &u.HasPassword, &u.CreatedAt,
			); err == nil {
				results = append(results, u)
			}
		}

		return &ListUsersOutput{Body: results}, nil
	})

	// Create User (Admin only)
	huma.Register(api, huma.Operation{
		OperationID: "createUser",
		Method:      http.MethodPost,
		Path:        "/api/users",
		Summary:     "Create a new user account (Admin only)",
		Tags:        []string{"Users"},
		Security: []map[string][]string{
			{"bearerAuth": {}},
		},
	}, func(ctx context.Context, input *CreateUserInput) (*SingleUserOutput, error) {
		if _, err := auth.RequireRoles(ctx, "admin"); err != nil {
			return nil, huma.Error403Forbidden(err.Error())
		}

		trimmedName := strings.TrimSpace(input.Body.Name)
		trimmedEmail := strings.TrimSpace(strings.ToLower(input.Body.Email))
		trimmedDeptID := strings.TrimSpace(input.Body.DepartmentID)
		if trimmedName == "" {
			return nil, huma.Error400BadRequest("กรุณาระบุชื่อ-นามสกุล")
		}
		if trimmedEmail == "" {
			return nil, huma.Error400BadRequest("กรุณาระบุอีเมล")
		}
		if trimmedDeptID == "" {
			return nil, huma.Error400BadRequest("กรุณาเลือกสังกัดหน่วยงาน")
		}
		if pool == nil {
			return nil, huma.Error503ServiceUnavailable("ฐานข้อมูลไม่พร้อมใช้งาน")
		}

		userID := uuid.New().String()
		role := strings.TrimSpace(input.Body.Role)
		if role == "" {
			role = "user"
		}
		position := NormalizeOptionalText(input.Body.Position)
		phone := NormalizeOptionalText(input.Body.Phone)

		var deptName, deptShortName, roleName *string
		_ = pool.QueryRow(ctx, "SELECT full_name, short_name FROM departments WHERE id = $1", trimmedDeptID).Scan(&deptName, &deptShortName)
		_ = pool.QueryRow(ctx, `SELECT name FROM "roles" WHERE id = $1`, role).Scan(&roleName)

		now := time.Now()
		_, err := pool.Exec(ctx, `
			INSERT INTO "user" (id, name, email, email_verified, role, banned, department_id, position, phone, created_at, updated_at)
			VALUES ($1, $2, $3, FALSE, $4, FALSE, $5, $6, $7, $8, $8)
		`, userID, trimmedName, trimmedEmail, role, trimmedDeptID, position, phone, now)

		if err != nil {
			return nil, huma.Error400BadRequest("ไม่สามารถเพิ่มบุคลากรได้ อีเมลนี้อาจมีอยู่ในระบบแล้ว")
		}

		hasPassword := false
		if input.Body.Password != nil && *input.Body.Password != "" {
			hashed, err := auth.HashPassword(*input.Body.Password)
			if err == nil {
				accountID := uuid.New().String()
				_, _ = pool.Exec(ctx, `
					INSERT INTO "account" (id, account_id, provider_id, user_id, password, created_at, updated_at)
					VALUES ($1, $2, 'credential', $3, $4, $5, $5)
				`, accountID, userID, userID, hashed, now)
				hasPassword = true
			}
		} else {
			// Send initial password setup email asynchronously via River queue
			token := uuid.New().String()
			verID := uuid.New().String()
			expiresAt := time.Now().Add(24 * time.Hour)
			_, _ = pool.Exec(ctx, `
				INSERT INTO verification (id, identifier, value, expires_at, created_at, updated_at)
				VALUES ($1, $2, $3, $4, NOW(), NOW())
			`, verID, trimmedEmail, token, expiresAt)

			resetURL := fmt.Sprintf("%s/set-password?token=%s", cfg.AppURL, token)
			if distributor != nil {
				_ = distributor.DistributeTaskSendEmail(ctx, trimmedEmail, trimmedName, resetURL)
			} else if emailService != nil {
				go func() {
					_ = emailService.SendResetPasswordEmail(trimmedEmail, trimmedName, resetURL)
				}()
			}
		}

		u := ManageUserDTO{
			ID:                  userID,
			Name:                trimmedName,
			Email:               trimmedEmail,
			EmailVerified:       false,
			Role:                role,
			RoleName:            roleName,
			Banned:              false,
			DepartmentID:        &trimmedDeptID,
			DepartmentName:      deptName,
			DepartmentShortName: deptShortName,
			Position:            position,
			Phone:               phone,
			HasPassword:         hasPassword,
			CreatedAt:           now,
		}

		return &SingleUserOutput{Body: u}, nil
	})

	// Update User (Admin only)
	huma.Register(api, huma.Operation{
		OperationID: "updateUser",
		Method:      http.MethodPut,
		Path:        "/api/users/{id}",
		Summary:     "Update user details, position, role, department, or ban status",
		Tags:        []string{"Users"},
		Security: []map[string][]string{
			{"bearerAuth": {}},
		},
	}, func(ctx context.Context, input *UpdateUserInput) (*SingleUserOutput, error) {
		claims, err := auth.RequireRoles(ctx, "admin")
		if err != nil {
			return nil, huma.Error403Forbidden(err.Error())
		}

		if err := ValidateUserUpdateGuard(claims.UserID, input.ID, input.Body.Name, input.Body.Banned); err != nil {
			return nil, huma.Error400BadRequest(err.Error())
		}
		if pool == nil {
			return nil, huma.Error503ServiceUnavailable("ฐานข้อมูลไม่พร้อมใช้งาน")
		}

		if input.Body.Email != nil {
			newEmail := strings.TrimSpace(strings.ToLower(*input.Body.Email))
			if newEmail == "" {
				return nil, huma.Error400BadRequest("อีเมลต้องไม่เป็นค่าว่าง")
			}

			var hasPassword bool
			var oldEmail string
			err := pool.QueryRow(ctx, `
				SELECT (a.password IS NOT NULL), u.email
				FROM "user" u
				LEFT JOIN "account" a ON a.user_id = u.id AND a.provider_id = 'credential'
				WHERE u.id = $1
			`, input.ID).Scan(&hasPassword, &oldEmail)
			if err != nil {
				return nil, huma.Error404NotFound("user not found")
			}

			if hasPassword && !strings.EqualFold(newEmail, oldEmail) {
				return nil, huma.Error400BadRequest("ไม่สามารถแก้ไขอีเมลของผู้ใช้งานที่ตั้งรหัสผ่านเรียบร้อยแล้ว")
			}

			if !strings.EqualFold(newEmail, oldEmail) {
				var count int
				_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM "user" WHERE LOWER(email) = LOWER($1) AND id != $2`, newEmail, input.ID).Scan(&count)
				if count > 0 {
					return nil, huma.Error400BadRequest("อีเมลนี้ถูกใช้งานแล้วในระบบ")
				}

				_, err = pool.Exec(ctx, `UPDATE "user" SET email = $2, email_verified = FALSE, updated_at = NOW() WHERE id = $1`, input.ID, newEmail)
				if err != nil {
					return nil, huma.Error500InternalServerError("ไม่สามารถอัปเดตอีเมลได้")
				}

				// Update any pending verification records for this user
				_, _ = pool.Exec(ctx, `UPDATE verification SET identifier = $1, updated_at = NOW() WHERE LOWER(identifier) = LOWER($2)`, newEmail, oldEmail)
			}
		}

		// Update fields conditionally
		if input.Body.Name != nil {
			_, _ = pool.Exec(ctx, `UPDATE "user" SET name = $2, updated_at = NOW() WHERE id = $1`, input.ID, strings.TrimSpace(*input.Body.Name))
		}
		if input.Body.Position != nil {
			pos := NormalizeOptionalText(input.Body.Position)
			_, _ = pool.Exec(ctx, `UPDATE "user" SET position = $2, updated_at = NOW() WHERE id = $1`, input.ID, pos)
		}
		if input.Body.Role != nil {
			_, _ = pool.Exec(ctx, `UPDATE "user" SET role = $2, updated_at = NOW() WHERE id = $1`, input.ID, *input.Body.Role)
		}
		if input.Body.DepartmentID != nil {
			deptID := strings.TrimSpace(*input.Body.DepartmentID)
			if deptID == "" {
				_, _ = pool.Exec(ctx, `UPDATE "user" SET department_id = NULL, updated_at = NOW() WHERE id = $1`, input.ID)
			} else {
				_, _ = pool.Exec(ctx, `UPDATE "user" SET department_id = $2, updated_at = NOW() WHERE id = $1`, input.ID, deptID)
			}
		}
		if input.Body.Phone != nil {
			ph := NormalizeOptionalText(input.Body.Phone)
			_, _ = pool.Exec(ctx, `UPDATE "user" SET phone = $2, updated_at = NOW() WHERE id = $1`, input.ID, ph)
		}
		if input.Body.Banned != nil {
			_, _ = pool.Exec(ctx, `UPDATE "user" SET banned = $2, updated_at = NOW() WHERE id = $1`, input.ID, *input.Body.Banned)
		}

		var u ManageUserDTO
		err = pool.QueryRow(ctx, `
			SELECT u.id, u.name, u.email, u.email_verified, u.image, u.role, r.name AS role_name, COALESCE(u.banned, FALSE),
			       u.department_id, d.full_name, d.short_name, u.position, u.phone, (a.password IS NOT NULL), u.created_at
			FROM "user" u
			LEFT JOIN "departments" d ON d.id = u.department_id
			LEFT JOIN "account" a ON a.user_id = u.id AND a.provider_id = 'credential'
			LEFT JOIN "roles" r ON r.id = u.role
			WHERE u.id = $1
		`, input.ID).Scan(
			&u.ID, &u.Name, &u.Email, &u.EmailVerified, &u.Image, &u.Role, &u.RoleName, &u.Banned,
			&u.DepartmentID, &u.DepartmentName, &u.DepartmentShortName, &u.Position, &u.Phone, &u.HasPassword, &u.CreatedAt,
		)

		if err != nil {
			return nil, huma.Error404NotFound("user not found")
		}

		return &SingleUserOutput{Body: u}, nil
	})

	// Send Password Reset Email (Admin trigger)
	huma.Register(api, huma.Operation{
		OperationID: "sendPasswordReset",
		Method:      http.MethodPost,
		Path:        "/api/users/{id}/reset-password",
		Summary:     "Send a password setup / reset email to the user",
		Tags:        []string{"Users"},
		Security: []map[string][]string{
			{"bearerAuth": {}},
		},
	}, func(ctx context.Context, input *struct {
		ID string `path:"id" doc:"User ID"`
	}) (*struct {
		Body struct {
			Success bool   `json:"success"`
			Message string `json:"message"`
		}
	}, error) {
		if _, err := auth.RequireRoles(ctx, "admin"); err != nil {
			return nil, huma.Error403Forbidden(err.Error())
		}

		var name, userEmail string
		err := pool.QueryRow(ctx, `SELECT name, email FROM "user" WHERE id = $1`, input.ID).Scan(&name, &userEmail)
		if err != nil {
			return nil, huma.Error404NotFound("user not found")
		}

		token := uuid.New().String()
		verID := uuid.New().String()
		expiresAt := time.Now().Add(1 * time.Hour)

		_, err = pool.Exec(ctx, `
			INSERT INTO verification (id, identifier, value, expires_at, created_at, updated_at)
			VALUES ($1, $2, $3, $4, NOW(), NOW())
		`, verID, userEmail, token, expiresAt)
		if err != nil {
			log.Printf("Failed to insert verification token: %v", err)
			return nil, huma.Error500InternalServerError("เกิดข้อผิดพลาดในการสร้างรหัสยืนยัน")
		}

		resetURL := fmt.Sprintf("%s/set-password?token=%s", cfg.AppURL, token)
		if distributor != nil {
			if err := distributor.DistributeTaskSendEmail(ctx, userEmail, name, resetURL); err != nil {
				log.Printf("[Users] Failed to enqueue reset email via River, fallback to sync: %v", err)
				_ = emailService.SendResetPasswordEmail(userEmail, name, resetURL)
			}
		} else {
			if err := emailService.SendResetPasswordEmail(userEmail, name, resetURL); err != nil {
				log.Printf("Failed to send reset email to %s: %v", userEmail, err)
				return nil, huma.Error500InternalServerError("ไม่สามารถส่งอีเมลได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง")
			}
		}

		out := &struct {
			Body struct {
				Success bool   `json:"success"`
				Message string `json:"message"`
			}
		}{}
		out.Body.Success = true
		out.Body.Message = "ระบบได้ส่งลิงก์สำหรับตั้งรหัสผ่านไปยัง " + userEmail + " เรียบร้อยแล้ว"
		return out, nil
	})
}
