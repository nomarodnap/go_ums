package ai

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	estimatorCacheTTL     = 6 * time.Hour
	estimatorCacheMaxSize = 500
)

type EstimateBillRequest struct {
	DepartmentID   string   `json:"departmentId,omitempty"`
	UtilityType    string   `json:"utilityType,omitempty"`
	ServiceNumbers []string `json:"serviceNumbers" minItems:"1"`
	BillingMonth   int      `json:"billingMonth"`
	BillingYear    int      `json:"billingYear"` // CE or BE
	Force          bool     `json:"force,omitempty"`
}

type BillEstimateHistoryPoint struct {
	YearCE      int     `json:"yearCE"`
	Month       int     `json:"month"`
	Amount      float64 `json:"amount"`
	UsageAmount float64 `json:"usageAmount,omitempty"`
}

type BillEstimateBaseline struct {
	HasEstimate          bool
	EstimatedAmount      float64
	LowerBound           float64
	UpperBound           float64
	RecentWeightedAvg    float64
	SameMonthLastYear    float64
	HasSameMonthLastYear bool
	MinHistory           float64
	MaxHistory           float64
	SampleMonths         int
	UsedDeptFallback     bool
	ConfidenceLevel      string // HIGH, MEDIUM, LOW
}

type EstimateBillResult struct {
	EstimatedAmount   *float64  `json:"estimatedAmount"`
	LowerBound        *float64  `json:"lowerBound,omitempty"`
	UpperBound        *float64  `json:"upperBound,omitempty"`
	BaselineAmount    *float64  `json:"baselineAmount,omitempty"`
	SameMonthLastYear *float64  `json:"sameMonthLastYear,omitempty"`
	SampleMonths      int       `json:"sampleMonths"`
	ConfidenceLevel   string    `json:"confidenceLevel"` // HIGH, MEDIUM, LOW
	Method            string    `json:"method"`          // ai, statistical, no_history
	Reasoning         string    `json:"reasoning"`
	Model             string    `json:"model"`
	Cached            bool      `json:"cached"`
	GeneratedAt       time.Time `json:"generatedAt"`
}

type estimatorCacheEntry struct {
	result    EstimateBillResult
	expiresAt time.Time
}

type EstimatorService struct {
	client *Client
	pool   *pgxpool.Pool
	now    func() time.Time

	mu    sync.RWMutex
	cache map[string]estimatorCacheEntry
}

func NewEstimatorService(client *Client, pool *pgxpool.Pool) *EstimatorService {
	return &EstimatorService{
		client: client,
		pool:   pool,
		now:    time.Now,
		cache:  make(map[string]estimatorCacheEntry),
	}
}

func (s *EstimatorService) IsConfigured() bool {
	return s != nil && s.client != nil && s.client.IsConfigured()
}

func (s *EstimatorService) Model() string {
	if s == nil || s.client == nil {
		return "statistical-baseline"
	}
	return s.client.Model()
}

func roundEstimateMoney(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return math.Round(v*100) / 100
}

func normalizeServiceNumKey(s string) string {
	return strings.ToLower(strings.TrimSpace(s))
}

// ExtractServiceHistoryAmount extracts the historical bill amount attributable to targetServices
// from either a single-meter bill or a combined multi-meter bill (using service_breakdown JSON when present).
func ExtractServiceHistoryAmount(
	targetServices []string,
	billServiceNumber string,
	serviceBreakdownJSON string,
	billInvoiceAmount float64,
) (float64, bool) {
	if billInvoiceAmount <= 0 || len(targetServices) == 0 {
		return 0, false
	}

	targetSet := make(map[string]struct{}, len(targetServices))
	for _, ts := range targetServices {
		k := normalizeServiceNumKey(ts)
		if k != "" {
			targetSet[k] = struct{}{}
		}
	}
	if len(targetSet) == 0 {
		return 0, false
	}

	rawParts := strings.Split(billServiceNumber, ",")
	billParts := make([]string, 0, len(rawParts))
	matchedKeys := make(map[string]struct{})
	for _, p := range rawParts {
		trimmed := strings.TrimSpace(p)
		if trimmed == "" {
			continue
		}
		billParts = append(billParts, trimmed)
		k := normalizeServiceNumKey(trimmed)
		if _, ok := targetSet[k]; ok {
			matchedKeys[k] = struct{}{}
		}
	}
	if len(matchedKeys) == 0 {
		return 0, false
	}

	// If every meter in the historical bill is included in targetServices, take full invoice amount.
	if len(matchedKeys) == len(billParts) {
		return roundEstimateMoney(billInvoiceAmount), true
	}

	// Otherwise try service_breakdown JSON for exact per-meter attribution.
	if strings.TrimSpace(serviceBreakdownJSON) != "" {
		var rawMap map[string]any
		if err := json.Unmarshal([]byte(serviceBreakdownJSON), &rawMap); err == nil && len(rawMap) > 0 {
			var sum float64
			foundCount := 0
			for k, v := range rawMap {
				if _, want := matchedKeys[normalizeServiceNumKey(k)]; !want {
					continue
				}
				switch val := v.(type) {
				case float64:
					if val > 0 {
						sum += val
						foundCount++
					}
				case string:
					cleaned := strings.ReplaceAll(strings.TrimSpace(val), ",", "")
					if parsed, pErr := strconv.ParseFloat(cleaned, 64); pErr == nil && parsed > 0 {
						sum += parsed
						foundCount++
					}
				}
			}
			if foundCount > 0 && sum > 0 {
				return roundEstimateMoney(sum), true
			}
		}
	}

	// Fallback: proportional share by matched meter count.
	if len(billParts) > 0 {
		share := billInvoiceAmount * (float64(len(matchedKeys)) / float64(len(billParts)))
		return roundEstimateMoney(share), true
	}
	return 0, false
}

// ComputeBillEstimateBaseline computes a deterministic recency-weighted + seasonal baseline estimate.
func ComputeBillEstimateBaseline(
	samples []BillEstimateHistoryPoint,
	targetYearCE int,
	targetMonth int,
	deptUtilityFallbackAvg float64,
) BillEstimateBaseline {
	valid := make([]BillEstimateHistoryPoint, 0, len(samples))
	for _, p := range samples {
		if p.Amount > 0 && p.YearCE > 0 && p.Month >= 1 && p.Month <= 12 {
			valid = append(valid, p)
		}
	}

	if len(valid) == 0 {
		if deptUtilityFallbackAvg > 0 {
			est := roundEstimateMoney(deptUtilityFallbackAvg)
			return BillEstimateBaseline{
				HasEstimate:      true,
				EstimatedAmount:  est,
				LowerBound:       roundEstimateMoney(math.Max(0, est*0.80)),
				UpperBound:       roundEstimateMoney(est * 1.20),
				MinHistory:       est,
				MaxHistory:       est,
				SampleMonths:     0,
				UsedDeptFallback: true,
				ConfidenceLevel:  "LOW",
			}
		}
		return BillEstimateBaseline{
			HasEstimate:     false,
			ConfidenceLevel: "LOW",
		}
	}

	sort.Slice(valid, func(i, j int) bool {
		return (valid[i].YearCE*12 + valid[i].Month) < (valid[j].YearCE*12 + valid[j].Month)
	})

	minH := valid[0].Amount
	maxH := valid[0].Amount
	var sameMonthLY float64
	hasSameMonthLY := false
	for _, p := range valid {
		if p.Amount < minH {
			minH = p.Amount
		}
		if p.Amount > maxH {
			maxH = p.Amount
		}
		if p.YearCE == targetYearCE-1 && p.Month == targetMonth {
			sameMonthLY = p.Amount
			hasSameMonthLY = true
		}
	}

	// Recency-weighted average over up to the latest 6 observations
	recent := valid
	if len(recent) > 6 {
		recent = valid[len(valid)-6:]
	}
	var weightedSum, weightTotal float64
	for i, p := range recent {
		w := float64(i + 1)
		weightedSum += p.Amount * w
		weightTotal += w
	}
	recentWeighted := weightedSum / weightTotal

	est := recentWeighted
	if hasSameMonthLY {
		if len(valid) >= 3 {
			est = 0.60*recentWeighted + 0.40*sameMonthLY
		} else {
			est = 0.50*recentWeighted + 0.50*sameMonthLY
		}
	}
	est = roundEstimateMoney(est)

	// Compute spread for confidence and bounds
	var mean float64
	for _, p := range recent {
		mean += p.Amount
	}
	mean /= float64(len(recent))
	var sqDiff float64
	for _, p := range recent {
		d := p.Amount - mean
		sqDiff += d * d
	}
	stdDev := 0.0
	if len(recent) > 1 {
		stdDev = math.Sqrt(sqDiff / float64(len(recent)))
	}
	cv := 0.0
	if mean > 0 {
		cv = stdDev / mean
	}

	margin := stdDev
	minMargin := est * 0.08
	maxMargin := est * 0.30
	if margin < minMargin {
		margin = minMargin
	}
	if margin > maxMargin {
		margin = maxMargin
	}

	conf := "LOW"
	switch {
	case (len(valid) >= 6 || (len(valid) >= 4 && hasSameMonthLY)) && cv <= 0.35:
		conf = "HIGH"
	case len(valid) >= 3:
		conf = "MEDIUM"
	default:
		conf = "LOW"
	}

	return BillEstimateBaseline{
		HasEstimate:          true,
		EstimatedAmount:      est,
		LowerBound:           roundEstimateMoney(math.Max(0, est-margin)),
		UpperBound:           roundEstimateMoney(est + margin),
		RecentWeightedAvg:    roundEstimateMoney(recentWeighted),
		SameMonthLastYear:    roundEstimateMoney(sameMonthLY),
		HasSameMonthLastYear: hasSameMonthLY,
		MinHistory:           roundEstimateMoney(minH),
		MaxHistory:           roundEstimateMoney(maxH),
		SampleMonths:         len(valid),
		ConfidenceLevel:      conf,
	}
}

// GuardrailAIEstimate ensures Gemini's proposed amount stays within grounded statistical bounds.
func GuardrailAIEstimate(
	aiEstimated float64,
	aiLower float64,
	aiUpper float64,
	base BillEstimateBaseline,
) (estimated float64, lower float64, upper float64, clamped bool) {
	if !base.HasEstimate || base.EstimatedAmount <= 0 {
		return 0, 0, 0, true
	}
	if math.IsNaN(aiEstimated) || math.IsInf(aiEstimated, 0) || aiEstimated <= 0 {
		return base.EstimatedAmount, base.LowerBound, base.UpperBound, true
	}

	minAllowed := base.EstimatedAmount * 0.55
	if base.MinHistory > 0 && base.MinHistory*0.70 < minAllowed {
		minAllowed = base.MinHistory * 0.70
	}
	if minAllowed < 0.01 {
		minAllowed = 0.01
	}

	maxAllowed := base.EstimatedAmount * 1.65
	if base.MaxHistory > 0 && base.MaxHistory*1.40 > maxAllowed {
		maxAllowed = base.MaxHistory * 1.40
	}

	if aiEstimated < minAllowed || aiEstimated > maxAllowed {
		return base.EstimatedAmount, base.LowerBound, base.UpperBound, true
	}

	est := roundEstimateMoney(aiEstimated)
	lo := roundEstimateMoney(aiLower)
	hi := roundEstimateMoney(aiUpper)

	if math.IsNaN(lo) || math.IsInf(lo, 0) || lo <= 0 || lo > est {
		lo = roundEstimateMoney(math.Max(0, est*0.90))
	}
	if math.IsNaN(hi) || math.IsInf(hi, 0) || hi < est || hi > maxAllowed*1.25 {
		hi = roundEstimateMoney(est * 1.10)
	}
	return est, lo, hi, false
}

func thaiSeasonLabel(month int) string {
	switch month {
	case 3, 4, 5:
		return "ฤดูร้อน (มีแนวโน้มใช้ไฟฟ้า/เครื่องปรับอากาศสูงขึ้น)"
	case 6, 7, 8, 9, 10:
		return "ฤดูฝน"
	default:
		return "ฤดูหนาว (อากาศเย็นลง)"
	}
}

func (s *EstimatorService) makeCacheKey(deptID, utilityType string, serviceNumbers []string, yearCE, month int) string {
	normNums := make([]string, 0, len(serviceNumbers))
	for _, sn := range serviceNumbers {
		if k := normalizeServiceNumKey(sn); k != "" {
			normNums = append(normNums, k)
		}
	}
	sort.Strings(normNums)
	return fmt.Sprintf("%s|%s|%s|%d-%02d", deptID, utilityType, strings.Join(normNums, ","), yearCE, month)
}

func (s *EstimatorService) getCached(key string) (EstimateBillResult, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	entry, ok := s.cache[key]
	if !ok || s.now().After(entry.expiresAt) {
		return EstimateBillResult{}, false
	}
	res := entry.result
	res.Cached = true
	return res, true
}

func (s *EstimatorService) setCached(key string, res EstimateBillResult) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.cache) >= estimatorCacheMaxSize {
		now := s.now()
		for k, v := range s.cache {
			if now.After(v.expiresAt) {
				delete(s.cache, k)
			}
		}
		if len(s.cache) >= estimatorCacheMaxSize {
			s.cache = make(map[string]estimatorCacheEntry)
		}
	}
	stored := res
	stored.Cached = false
	s.cache[key] = estimatorCacheEntry{
		result:    stored,
		expiresAt: s.now().Add(estimatorCacheTTL),
	}
}

func (s *EstimatorService) loadEstimateHistory(
	ctx context.Context,
	deptID string,
	utilityType string,
	serviceNumbers []string,
	targetYearCE int,
	targetMonth int,
) ([]BillEstimateHistoryPoint, float64) {
	if s.pool == nil || len(serviceNumbers) == 0 {
		return nil, 0
	}

	targetYM := targetYearCE*12 + targetMonth
	minYM := targetYM - 24

	rows, err := s.pool.Query(ctx, `
		SELECT
			CASE WHEN billing_year > 2400 THEN billing_year - 543 ELSE billing_year END AS year_ce,
			billing_month,
			COALESCE(service_number, ''),
			COALESCE(service_breakdown, ''),
			COALESCE(invoice_amount, 0)::float8,
			COALESCE(usage_amount, 0)::float8
		FROM utility_bills
		WHERE ($1::text = '' OR department_id = $1)
		  AND ($2::text = '' OR utility_type = $2)
		  AND invoice_amount IS NOT NULL AND invoice_amount > 0
		  AND billing_year > 0 AND billing_month BETWEEN 1 AND 12
		  AND ((CASE WHEN billing_year > 2400 THEN billing_year - 543 ELSE billing_year END) * 12 + billing_month) >= $3
		  AND ((CASE WHEN billing_year > 2400 THEN billing_year - 543 ELSE billing_year END) * 12 + billing_month) < $4
		ORDER BY year_ce DESC, billing_month DESC
		LIMIT 400
	`, deptID, utilityType, minYM, targetYM)
	if err != nil {
		return nil, 0
	}
	defer rows.Close()

	byMonth := make(map[int]*BillEstimateHistoryPoint)
	var deptFallbackSum float64
	var deptFallbackMeterCount int

	for rows.Next() {
		var yr, mo int
		var sn, breakdown string
		var invAmt, usageAmt float64
		if scanErr := rows.Scan(&yr, &mo, &sn, &breakdown, &invAmt, &usageAmt); scanErr != nil {
			continue
		}

		// Collect department fallback average per meter
		if invAmt > 0 {
			partCount := 0
			for _, p := range strings.Split(sn, ",") {
				if strings.TrimSpace(p) != "" {
					partCount++
				}
			}
			if partCount == 0 {
				partCount = 1
			}
			deptFallbackSum += invAmt
			deptFallbackMeterCount += partCount
		}

		matchedAmt, matched := ExtractServiceHistoryAmount(serviceNumbers, sn, breakdown, invAmt)
		if !matched || matchedAmt <= 0 {
			continue
		}
		ym := yr*12 + mo
		pt, ok := byMonth[ym]
		if !ok {
			pt = &BillEstimateHistoryPoint{YearCE: yr, Month: mo}
			byMonth[ym] = pt
		}
		pt.Amount = roundEstimateMoney(pt.Amount + matchedAmt)
		if usageAmt > 0 {
			pt.UsageAmount = roundEstimateMoney(pt.UsageAmount + usageAmt)
		}
	}

	points := make([]BillEstimateHistoryPoint, 0, len(byMonth))
	for _, pt := range byMonth {
		points = append(points, *pt)
	}
	sort.Slice(points, func(i, j int) bool {
		return (points[i].YearCE*12 + points[i].Month) < (points[j].YearCE*12 + points[j].Month)
	})

	deptFallback := 0.0
	if len(points) == 0 && deptFallbackMeterCount > 0 {
		avgPerMeter := deptFallbackSum / float64(deptFallbackMeterCount)
		deptFallback = roundEstimateMoney(avgPerMeter * float64(len(serviceNumbers)))
	}

	return points, deptFallback
}

// EstimateBill computes an AI-assisted utility bill estimate using historical meter bills,
// seasonal context, deterministic guardrails, and graceful statistical fallback.
func (s *EstimatorService) EstimateBill(
	ctx context.Context,
	scope UserScope,
	req EstimateBillRequest,
) (*EstimateBillResult, error) {
	deptID, err := resolveDeptIDForWriteAction(scope, req.DepartmentID)
	if err != nil {
		return nil, err
	}

	cleanNums := make([]string, 0, len(req.ServiceNumbers))
	seenNums := make(map[string]struct{}, len(req.ServiceNumbers))
	for _, raw := range req.ServiceNumbers {
		for _, part := range strings.Split(raw, ",") {
			trimmed := strings.TrimSpace(part)
			if trimmed == "" {
				continue
			}
			k := normalizeServiceNumKey(trimmed)
			if _, dup := seenNums[k]; !dup {
				seenNums[k] = struct{}{}
				cleanNums = append(cleanNums, trimmed)
			}
		}
	}
	if len(cleanNums) == 0 {
		return nil, fmt.Errorf("%w: กรุณาเลือกหมายเลขผู้ใช้หรือรหัสเครื่องวัดอย่างน้อย 1 หมายเลข", ErrInvalidInput)
	}

	now := s.now()
	billMonth := req.BillingMonth
	if billMonth < 1 || billMonth > 12 {
		billMonth = int(now.Month())
	}
	billYearCE := NormalizeBillingYearCE(req.BillingYear, now)
	utilType := NormalizeUtilityType(req.UtilityType)
	if !isCanonicalUtilityType(utilType) {
		utilType = strings.TrimSpace(req.UtilityType)
	}

	cacheKey := s.makeCacheKey(deptID, utilType, cleanNums, billYearCE, billMonth)
	if !req.Force {
		if cachedRes, ok := s.getCached(cacheKey); ok {
			return &cachedRes, nil
		}
	}

	history, deptFallback := s.loadEstimateHistory(ctx, deptID, utilType, cleanNums, billYearCE, billMonth)
	base := ComputeBillEstimateBaseline(history, billYearCE, billMonth, deptFallback)

	if !base.HasEstimate {
		res := EstimateBillResult{
			EstimatedAmount: nil,
			SampleMonths:    0,
			ConfidenceLevel: "LOW",
			Method:          "no_history",
			Reasoning:       "ยังไม่มีประวัติใบแจ้งหนี้ย้อนหลังสำหรับหมายเลขผู้ใช้หรือหมวดสาธารณูปโภคนี้ในระบบ",
			Model:           "statistical-baseline",
			Cached:          false,
			GeneratedAt:     now,
		}
		return &res, nil
	}

	baseVal := base.EstimatedAmount
	loVal := base.LowerBound
	hiVal := base.UpperBound
	var sameMonthPtr *float64
	if base.HasSameMonthLastYear {
		v := base.SameMonthLastYear
		sameMonthPtr = &v
	}

	// Build default statistical fallback result
	fallbackReason := fmt.Sprintf("คำนวณจากสถิติบิลย้อนหลัง %d เดือนล่าสุด (เฉลี่ยถ่วงน้ำหนัก)", base.SampleMonths)
	if base.UsedDeptFallback {
		fallbackReason = "ยังไม่พบประวัติย้อนหลังของหมายเลขนี้โดยตรง จึงประมาณการจากค่าเฉลี่ยในหมวดสาธารณูปโภคเดียวกันของหน่วยงาน"
	} else if base.HasSameMonthLastYear {
		fallbackReason = fmt.Sprintf(
			"คำนวณจากประวัติย้อนหลัง %d เดือน ผสมผสานกับยอดเดือนเดียวกันปีก่อน (฿%.2f) ตามฤดูกาล",
			base.SampleMonths, base.SameMonthLastYear,
		)
	}

	result := EstimateBillResult{
		EstimatedAmount:   &baseVal,
		LowerBound:        &loVal,
		UpperBound:        &hiVal,
		BaselineAmount:    &baseVal,
		SameMonthLastYear: sameMonthPtr,
		SampleMonths:      base.SampleMonths,
		ConfidenceLevel:   base.ConfidenceLevel,
		Method:            "statistical",
		Reasoning:         fallbackReason,
		Model:             "statistical-baseline",
		Cached:            false,
		GeneratedAt:       now,
	}

	// Refine with Gemini AI when configured
	if s.IsConfigured() {
		recentSlice := history
		if len(recentSlice) > 12 {
			recentSlice = history[len(history)-12:]
		}
		promptData := map[string]any{
			"utilityType":         utilType,
			"meterCount":          len(cleanNums),
			"targetMonth":         billMonth,
			"targetMonthThai":     thaiMonthShortLabels[billMonth],
			"targetYearBE":        billYearCE + 543,
			"seasonContext":       thaiSeasonLabel(billMonth),
			"sampleMonths":        base.SampleMonths,
			"usedDeptFallback":    base.UsedDeptFallback,
			"statisticalBaseline": base.EstimatedAmount,
			"recentWeightedAvg":   base.RecentWeightedAvg,
			"sameMonthLastYear":   sameMonthPtr,
			"baselineLowerBound":  base.LowerBound,
			"baselineUpperBound":  base.UpperBound,
			"history":             recentSlice,
		}
		ctxJSON, _ := json.Marshal(promptData)

		sysPrompt := `คุณคือผู้เชี่ยวชาญการพยากรณ์ค่าสาธารณูปโภค กรมประมง (UMS)
วิเคราะห์ประวัติค่าใช้จ่ายย้อนหลัง แนวโน้มล่าสุด ฤดูกาลของประเทศไทย และค่าฐานทางสถิติ เพื่อประมาณการค่าใช้จ่ายรอบบิลเป้าหมาย
ตอบเป็น JSON เท่านั้น:
{
  "estimatedAmount": 12345.67,
  "lowerBound": 11000.00,
  "upperBound": 13500.00,
  "confidenceLevel": "HIGH | MEDIUM | LOW",
  "reasoning": "อธิบายเหตุผลภาษาไทยกระชับ 1-2 ประโยค (ห้ามใช้ภาษาอังกฤษแทรก)"
}
กติกาสำคัญ:
- estimatedAmount ต้องเป็นตัวเลขบวกทศนิยม 2 ตำแหน่ง อิงจากข้อมูลประวัติจริงและ statisticalBaseline อย่างสมเหตุสมผล
- lowerBound <= estimatedAmount <= upperBound
- หาก sampleMonths < 3 หรือ usedDeptFallback เป็น true ให้ตั้ง confidenceLevel เป็น "LOW"
- reasoning ต้องเป็นภาษาไทยล้วน สั้น กระชับ เข้าใจง่ายสำหรับเจ้าหน้าที่การเงิน`

		type aiEstimatePayload struct {
			EstimatedAmount float64 `json:"estimatedAmount"`
			LowerBound      float64 `json:"lowerBound"`
			UpperBound      float64 `json:"upperBound"`
			ConfidenceLevel string  `json:"confidenceLevel"`
			Reasoning       string  `json:"reasoning"`
		}

		aiCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()

		temp := 0.15
		resp, aiErr := s.client.GenerateContent(aiCtx, GenerateContentRequest{
			SystemInstruction: &Content{Parts: []Part{{Text: sysPrompt}}},
			Contents: []Content{{
				Role:  "user",
				Parts: []Part{{Text: "ข้อมูลประวัติสำหรับประมาณการ:\n" + string(ctxJSON)}},
			}},
			GenerationConfig: &GenerationConfig{
				Temperature:      &temp,
				MaxOutputTokens:  1024,
				ResponseMIMEType: "application/json",
			},
		})
		if aiErr == nil {
			if parsed, decErr := decodeGeminiCandidate[aiEstimatePayload](resp); decErr == nil && parsed != nil {
				est, lo, hi, clamped := GuardrailAIEstimate(parsed.EstimatedAmount, parsed.LowerBound, parsed.UpperBound, base)
				result.EstimatedAmount = &est
				result.LowerBound = &lo
				result.UpperBound = &hi
				result.Method = "ai"
				result.Model = s.Model()

				conf := strings.ToUpper(strings.TrimSpace(parsed.ConfidenceLevel))
				if conf == "HIGH" || conf == "MEDIUM" || conf == "LOW" {
					if base.UsedDeptFallback || base.SampleMonths < 3 {
						conf = "LOW"
					}
					result.ConfidenceLevel = conf
				}
				if reason := strings.TrimSpace(parsed.Reasoning); reason != "" {
					if clamped {
						result.Reasoning = reason + " (ปรับให้อยู่ในช่วงสมเหตุสมผลตามสถิติย้อนหลัง)"
					} else {
						result.Reasoning = reason
					}
				}
			}
		}
	}

	s.setCached(cacheKey, result)
	return &result, nil
}
