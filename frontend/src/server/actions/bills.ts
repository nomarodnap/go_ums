"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";

const BACKEND_URL =
  process.env.INTERNAL_API_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  "http://localhost:8080";

async function getAuthHeaders() {
  const cookieStore = await cookies();
  const authToken =
    cookieStore.get("auth_token")?.value ||
    cookieStore.get("better-auth.session_token")?.value ||
    cookieStore.get("__Secure-better-auth.session_token")?.value;
  const reqHeaders: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (authToken) {
    reqHeaders["Authorization"] = `Bearer ${authToken}`;
    reqHeaders["Cookie"] = `auth_token=${authToken}; better-auth.session_token=${authToken}`;
  }
  return reqHeaders;
}

async function saveFile(file: File | null) {
  if (!file || file.size === 0) return null;

  const formData = new FormData();
  formData.append("file", file);

  const authHeaders = await getAuthHeaders();
  const headers: Record<string, string> = {};
  if (authHeaders["Authorization"]) {
    headers["Authorization"] = authHeaders["Authorization"];
  }
  if (authHeaders["Cookie"]) {
    headers["Cookie"] = authHeaders["Cookie"];
  }

  const res = await fetch(`${BACKEND_URL}/api/upload`, {
    method: "POST",
    headers,
    body: formData,
  });

  if (!res.ok) {
    const errorText = await res.text();
    throw new Error(
      `Failed to upload file to storage: ${errorText || res.statusText}`,
    );
  }

  const data = (await res.json()) as { url: string };
  return data.url;
}

const ALLOWED_FUND_SOURCES = [
  "งบประมาณ",
  "เงินทุนหมุนเวียน",
  "เงินนอกงบประมาณอื่นๆ",
  "เงินสมทบ",
] as const;

type ParsedDisbursementInput = {
  id?: string;
  fundSource: string;
  paymentDate: string;
  budgetCode: string;
  paymentDocNumber: string;
  docType: string;
  accountCode: string;
  paidAmount: number;
  existingAttachmentUrl?: string | null;
};

function parseDisbursementsFromFormData(
  formData: FormData,
  fallback: {
    paymentDate?: string;
    budgetCode?: string;
    paymentDocNumber?: string;
    docType?: string;
    accountCode?: string;
    paidAmount?: number;
  },
): { items: ParsedDisbursementInput[]; fromJson: boolean } {
  const rawJson = formData.get("disbursementsJson")?.toString()?.trim();
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson);
      if (Array.isArray(parsed)) {
        const items: ParsedDisbursementInput[] = parsed.map((entry: any) => ({
          id: typeof entry?.id === "string" ? entry.id : undefined,
          fundSource: String(entry?.fundSource ?? "").trim(),
          paymentDate: String(entry?.paymentDate ?? "").trim(),
          budgetCode: String(entry?.budgetCode ?? "").trim(),
          paymentDocNumber: String(entry?.paymentDocNumber ?? "").trim(),
          docType: String(entry?.docType ?? "").trim(),
          accountCode: String(entry?.accountCode ?? fallback.accountCode ?? "").trim(),
          paidAmount: Number(entry?.paidAmount ?? 0),
          existingAttachmentUrl:
            typeof entry?.existingAttachmentUrl === "string" && entry.existingAttachmentUrl.trim()
              ? entry.existingAttachmentUrl.trim()
              : null,
        }));
        return { items, fromJson: true };
      }
    } catch {
      return { items: [], fromJson: true };
    }
  }

  return {
    fromJson: false,
    items: [
      {
        fundSource: "งบประมาณ",
        paymentDate: String(fallback.paymentDate ?? "").trim(),
        budgetCode: String(fallback.budgetCode ?? "").trim(),
        paymentDocNumber: String(fallback.paymentDocNumber ?? "").trim(),
        docType: String(fallback.docType ?? "").trim(),
        accountCode: String(fallback.accountCode ?? "").trim(),
        paidAmount: Number(fallback.paidAmount ?? 0),
      },
    ],
  };
}

function validateSplitDisbursements(
  items: ParsedDisbursementInput[],
  invoiceAmount: number | undefined,
  costCenterCode: string | undefined,
  formData: FormData,
  fromJson: boolean,
  existingBill?: any,
): {
  errors: Record<string, string[]>;
  filesByIdx: (File | null)[];
  resolvedExistingUrlByIdx: (string | null)[];
} {
  const errors: Record<string, string[]> = {};
  const filesByIdx: (File | null)[] = [];
  const resolvedExistingUrlByIdx: (string | null)[] = [];

  const addErr = (key: string, msg: string) => {
    if (!errors[key]) errors[key] = [];
    errors[key].push(msg);
  };

  if (!costCenterCode || costCenterCode.trim() === "" || costCenterCode.trim() === "-") {
    addErr(
      "costCenterCode",
      "ไม่พบรหัสศูนย์ต้นทุนของหน่วยงานที่เบิกจ่าย (กรุณาตรวจสอบข้อมูลหน่วยงานหรือระบุหน่วยงานฝากเบิก)",
    );
  }

  if (items.length === 0) {
    addErr("disbursements", "กรุณาเลือกประเภทการเบิกจ่ายอย่างน้อย 1 ประเภท");
    return { errors, filesByIdx, resolvedExistingUrlByIdx };
  }
  if (items.length > ALLOWED_FUND_SOURCES.length) {
    addErr("disbursements", "เลือกประเภทการเบิกจ่ายได้ไม่เกิน 4 ประเภท");
    return { errors, filesByIdx, resolvedExistingUrlByIdx };
  }

  // Collect valid existing attachment URLs from existingBill in edit mode
  const existingByFund = new Map<string, string>();
  if (existingBill) {
    if (Array.isArray(existingBill.disbursements)) {
      for (const d of existingBill.disbursements) {
        const url = d?.attachmentDirectPayment || d?.attachmentKtbReport;
        if (d?.fundSource && url) existingByFund.set(String(d.fundSource), String(url));
      }
    }
    const legacyUrl = existingBill.attachmentDirectPayment || existingBill.attachmentKtbReport;
    if (legacyUrl && existingByFund.size === 0) {
      const legacyFund = (ALLOWED_FUND_SOURCES as readonly string[]).includes(
        String(existingBill.fundSource || "").trim(),
      )
        ? String(existingBill.fundSource).trim()
        : "งบประมาณ";
      existingByFund.set(legacyFund, String(legacyUrl));
    }
  }

  const seenFunds = new Set<string>();
  let totalSatang = 0;

  items.forEach((item, idx) => {
    const prefix = `disbursements.${idx}`;
    if (!(ALLOWED_FUND_SOURCES as readonly string[]).includes(item.fundSource)) {
      addErr("disbursements", `ประเภทการเบิกจ่าย "${item.fundSource}" ไม่ถูกต้อง`);
    } else if (seenFunds.has(item.fundSource)) {
      addErr("disbursements", `ประเภทการเบิกจ่าย "${item.fundSource}" ซ้ำกัน`);
    } else {
      seenFunds.add(item.fundSource);
    }

    if (!item.paymentDate) {
      addErr(`${prefix}.paymentDate`, "กรุณาระบุวันที่เอกสาร");
    }
    if (!item.budgetCode) {
      addErr(`${prefix}.budgetCode`, "กรุณาระบุหรือเลือกรหัสงบประมาณ");
    }
    if (!item.paymentDocNumber) {
      addErr(`${prefix}.paymentDocNumber`, "กรุณาระบุเลขเอกสาร");
    }
    if (!item.docType) {
      addErr(`${prefix}.docType`, "กรุณาระบุประเภทเอกสาร (เช่น KC)");
    }
    if (!item.accountCode) {
      addErr(`${prefix}.accountCode`, "กรุณาระบุรหัสแยกประเภท");
    }
    if (!Number.isFinite(item.paidAmount) || Math.round(item.paidAmount * 100) <= 0) {
      addErr(`${prefix}.paidAmount`, "กรุณาระบุจำนวนเงินที่เบิกจ่ายมากกว่า 0 บาท");
    } else {
      totalSatang += Math.round(item.paidAmount * 100);
    }

    const indexedFile = formData.get(`attachmentDirectPayment_${idx}`) as File | null;
    const legacyFile =
      !fromJson && idx === 0
        ? ((formData.get("attachmentDirectPayment") as File | null) ||
            (formData.get("attachmentKtbReport") as File | null))
        : null;
    const file = indexedFile && indexedFile.size > 0
      ? indexedFile
      : legacyFile && legacyFile.size > 0
        ? legacyFile
        : null;
    filesByIdx.push(file);

    const preservedUrl =
      existingByFund.get(item.fundSource) || item.existingAttachmentUrl || null;
    resolvedExistingUrlByIdx.push(preservedUrl);

    if (!file && !preservedUrl) {
      addErr(
        `${prefix}.attachmentDirectPayment`,
        `กรุณาแนบไฟล์รายงานจ่ายตรง / รายงาน KTB (${item.fundSource || "การเบิกจ่าย"})`,
      );
    }
  });

  if (invoiceAmount !== undefined && Number.isFinite(invoiceAmount)) {
    const invoiceSatang = Math.round(invoiceAmount * 100);
    if (totalSatang !== invoiceSatang) {
      const diffSatang = invoiceSatang - totalSatang;
      const fmt = (s: number) =>
        (s / 100).toLocaleString("th-TH", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
      if (diffSatang > 0) {
        addErr(
          "disbursementsTotal",
          `ผลรวมจำนวนเงินที่เบิกจ่าย (฿${fmt(totalSatang)}) ต้องเท่ากับรวมเป็นจำนวนเงินในใบแจ้งหนี้ (฿${fmt(invoiceSatang)}) พอดี — ยังขาดอีก ฿${fmt(diffSatang)}`,
        );
      } else {
        addErr(
          "disbursementsTotal",
          `ผลรวมจำนวนเงินที่เบิกจ่าย (฿${fmt(totalSatang)}) ต้องเท่ากับรวมเป็นจำนวนเงินในใบแจ้งหนี้ (฿${fmt(invoiceSatang)}) พอดี — เกินอยู่ ฿${fmt(-diffSatang)}`,
        );
      }
    }
  }

  return { errors, filesByIdx, resolvedExistingUrlByIdx };
}

const createBillSchema = z
  .object({
    departmentId: z.string().min(1, "กรุณาเลือกหน่วยงาน"),
    utilityType: z.string().min(1, "กรุณาเลือกประเภทสาธารณูปโภค"),
    billingMonth: z.string().min(1, "กรุณาเลือกเดือนที่ออกบิล"),
    provider: z.string().optional(),
    serviceNumber: z
      .string()
      .min(
        1,
        "กรุณาเลือกหมายเลขผู้ใช้ / รหัสเครื่องวัดอย่างน้อย 1 หมายเลข\n(หากไม่มีหมายเลขที่ต้องการ ให้กดปุ่มจัดการรหัสเครื่องวัด)",
      ),
    serviceBreakdown: z.string().optional(),
    locationType: z.string().optional(),
    amountBaht: z.coerce.number().optional(),
    unitsUsed: z.coerce.number().optional(),
    estimatedAmount: z.coerce.number().optional(),
    documentRef: z.string().optional(),
    invoiceDate: z.string().optional(),
    receivedDate: z.string().optional(),
    invoiceStatus: z.enum(["RECEIVED", "NOT_RECEIVED"]).optional(),
    paymentStatus: z.enum(["PENDING", "PAID"]),
    paymentDate: z.string().optional(),
    receiptPaymentDate: z.string().optional(),
    sentToDisbursingDate: z.string().optional(),
    disbursingReceivedDate: z.string().optional(),
    paymentDocNumber: z.string().optional(),
    costCenterCode: z.string().optional(),
    docType: z.string().optional(),
    accountCode: z.string().optional(),
    budgetCode: z.string().optional(),
    paidAmount: z.coerce.number().optional(),
    disbursingType: z.string().optional(),
    depositUnitId: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if ((data.disbursingType === "หน่วยฝากเบิก" || data.disbursingType === "หน่วยงานฝากเบิก") && !data.depositUnitId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "กรุณาระบุหน่วยงานที่รับฝากเบิก",
        path: ["depositUnitId"],
      });
    }

    if (data.invoiceStatus === "RECEIVED") {
      if (!data.invoiceDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "กรุณาระบุวันที่ใบแจ้งหนี้",
          path: ["invoiceDate"],
        });
      }
      if (!data.receivedDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "กรุณาระบุวันที่ลงรับใบแจ้งหนี้",
          path: ["receivedDate"],
        });
      }
      if (!data.documentRef || data.documentRef.trim() === "") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "กรุณาระบุเลขที่ใบแจ้งหนี้ (Invoice)",
          path: ["documentRef"],
        });
      }
      if (
        data.amountBaht === undefined ||
        isNaN(data.amountBaht) ||
        data.amountBaht < 0
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "กรุณาระบุยอดรวมจำนวนเงิน (บาท)",
          path: ["amountBaht"],
        });
      }
      if (
        (data.utilityType === "ค่าไฟฟ้า" ||
          data.utilityType === "ค่าประปา&น้ำบาดาล") &&
        (data.unitsUsed === undefined || isNaN(data.unitsUsed))
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "กรุณาระบุปริมาณการใช้ (kWh / m³)",
          path: ["unitsUsed"],
        });
      }
    }
  });

const updateBillSchema = createBillSchema.extend({
  billId: z.string().min(1, "ไม่พบรหัสบิลที่ต้องการแก้ไข"),
});

export async function createBill(prevState: unknown, formData: FormData) {
  try {
    const rawData = {
      departmentId: (formData.get("departmentId") as string) || "",
      utilityType: (formData.get("utilityType") as string) || "",
      billingMonth: (formData.get("billingMonth") as string) || "",
      provider: formData.get("provider") || undefined,
      serviceNumber: formData.get("serviceNumber")?.toString() || "",
      serviceBreakdown:
        formData.get("serviceBreakdown")?.toString() || undefined,
      locationType: formData.get("locationType") || undefined,
      amountBaht: formData.get("amountBaht") || undefined,
      estimatedAmount: formData.get("estimatedAmount") || undefined,
      unitsUsed: formData.get("unitsUsed") || undefined,
      documentRef: formData.get("documentRef") || undefined,
      invoiceDate: formData.get("invoiceDate") || undefined,
      receivedDate: formData.get("receivedDate") || undefined,
      invoiceStatus: formData.get("invoiceStatus") || undefined,
      paymentStatus: formData.get("paymentStatus"),
      paymentDate: formData.get("paymentDate") || undefined,
      receiptPaymentDate: formData.get("receiptPaymentDate") || undefined,
      sentToDisbursingDate: formData.get("sentToDisbursingDate") || undefined,
      disbursingReceivedDate:
        formData.get("disbursingReceivedDate") || undefined,
      paymentDocNumber: formData.get("paymentDocNumber") || undefined,
      costCenterCode: formData.get("costCenterCode") || undefined,
      docType: formData.get("docType") || undefined,
      accountCode: formData.get("accountCode") || undefined,
      budgetCode: formData.get("budgetCode") || undefined,
      paidAmount: formData.get("paidAmount") || undefined,
      disbursingType: formData.get("disbursingType") || undefined,
      depositUnitId:
        formData.get("depositUnit") ||
        formData.get("depositUnitId") ||
        undefined,
    };

    const parsed = createBillSchema.safeParse(rawData);
    const mergedErrors: Record<string, string[]> = parsed.success
      ? {}
      : { ...(parsed.error.flatten().fieldErrors as Record<string, string[]>) };

    const paymentStatusVal = String(rawData.paymentStatus || "PENDING");
    const invoiceStatusVal = String(rawData.invoiceStatus || "RECEIVED");
    const invoiceAmountNum =
      rawData.amountBaht !== undefined && rawData.amountBaht !== ""
        ? Number(rawData.amountBaht)
        : undefined;

    const { items: parsedDisbursements, fromJson: disbFromJson } =
      paymentStatusVal === "PAID"
        ? parseDisbursementsFromFormData(formData, {
            paymentDate: rawData.paymentDate as string | undefined,
            budgetCode: rawData.budgetCode as string | undefined,
            paymentDocNumber: rawData.paymentDocNumber as string | undefined,
            docType: rawData.docType as string | undefined,
            accountCode: rawData.accountCode as string | undefined,
            paidAmount: rawData.paidAmount ? Number(rawData.paidAmount) : undefined,
          })
        : { items: [], fromJson: false };

    let disbFiles: (File | null)[] = [];
    if (paymentStatusVal === "PAID") {
      const disbCheck = validateSplitDisbursements(
        parsedDisbursements,
        invoiceAmountNum,
        rawData.costCenterCode as string | undefined,
        formData,
        disbFromJson,
      );
      Object.assign(mergedErrors, disbCheck.errors);
      disbFiles = disbCheck.filesByIdx;
    }

    const invoiceFile = formData.get("attachmentInvoice") as File | null;
    const receiptFile = formData.get("attachmentReceipt") as File | null;

    if (invoiceStatusVal === "RECEIVED" && (!invoiceFile || invoiceFile.size === 0)) {
      mergedErrors.attachmentInvoice = ["กรุณาแนบไฟล์เอกสารใบแจ้งหนี้"];
    }

    const receiptStatus =
      paymentStatusVal !== "PAID"
        ? "NOT_RECEIVED"
        : ((formData.get("receiptStatus") as string) || "NOT_RECEIVED");

    if (receiptStatus === "RECEIVED" && (!receiptFile || receiptFile.size === 0)) {
      mergedErrors.attachmentReceipt = ["กรุณาแนบไฟล์ใบเสร็จรับเงิน"];
    }

    if (!parsed.success || Object.keys(mergedErrors).length > 0) {
      return {
        success: false,
        error: mergedErrors,
      };
    }

    const [yearStr, monthStr] = (parsed.data.billingMonth || "").split("-");
    const billingYear = parseInt(yearStr, 10) || new Date().getFullYear();
    const billingMonth = parseInt(monthStr, 10) || new Date().getMonth() + 1;

    // Check duplicate service numbers before uploading files
    const inputNumbers = parsed.data.serviceNumber
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    if (inputNumbers.length > 0 && parsed.data.departmentId) {
      try {
        const checkRes = await fetch(
          `${BACKEND_URL}/api/bills?departmentId=${encodeURIComponent(
            parsed.data.departmentId,
          )}&billingYear=${billingYear}&billingMonth=${billingMonth}`,
          {
            headers: await getAuthHeaders(),
            cache: "no-store",
          },
        );
        if (checkRes.ok) {
          const existingBills = (await checkRes.json()) as any[];
          const billsArray = Array.isArray(existingBills)
            ? existingBills
            : Array.isArray((existingBills as any)?.body)
              ? (existingBills as any).body
              : [];

          for (const eb of billsArray) {
            if (eb.serviceNumber) {
              const ebParts = eb.serviceNumber
                .split(",")
                .map((s: string) => s.trim().toLowerCase());
              for (const num of inputNumbers) {
                if (ebParts.includes(num.toLowerCase())) {
                  return {
                    success: false,
                    error: {
                      serviceNumber: [
                        `หมายเลข ${num} ได้รับการบันทึกบิลประจำเดือน ${billingMonth}/${billingYear} ไปแล้ว (รหัสบิล: ${eb.billCode || eb.id}) ไม่อนุญาตให้บันทึกซ้ำ`,
                      ],
                    },
                  };
                }
              }
            }
          }
        }
      } catch (err) {
        console.warn("Failed pre-checking duplicate bills:", err);
      }
    }

    const [invoicePath, receiptPath, uploadedDisbPaths] = await Promise.all([
      saveFile(invoiceFile),
      saveFile(receiptFile),
      Promise.all(disbFiles.map((f) => saveFile(f))),
    ]);

    const disbursementsPayload =
      parsed.data.paymentStatus === "PAID"
        ? parsedDisbursements.map((item, idx) => ({
            fundSource: item.fundSource,
            paymentDate: item.paymentDate ? new Date(item.paymentDate).toISOString() : undefined,
            costCenterCode: parsed.data.costCenterCode || undefined,
            budgetCode: item.budgetCode || undefined,
            paymentDocNumber: item.paymentDocNumber || undefined,
            docType: item.docType || undefined,
            accountCode: item.accountCode || parsed.data.accountCode || undefined,
            paidAmount: Math.round(item.paidAmount * 100) / 100,
            attachmentDirectPayment: uploadedDisbPaths[idx] || undefined,
            sortOrder: idx,
          }))
        : [];

    const primaryDisb = disbursementsPayload[0];
    const totalPaidFromDisb =
      disbursementsPayload.length > 0
        ? Math.round(
            disbursementsPayload.reduce((acc, d) => acc + d.paidAmount, 0) * 100,
          ) / 100
        : undefined;

    const payload = {
      departmentId: parsed.data.departmentId,
      utilityType: parsed.data.utilityType,
      billingMonth,
      billingYear,
      provider: parsed.data.provider || undefined,
      serviceNumber: parsed.data.serviceNumber || undefined,
      serviceBreakdown: parsed.data.serviceBreakdown || undefined,
      invoiceNumber: parsed.data.documentRef || undefined,
      invoiceDate: parsed.data.invoiceDate ? new Date(parsed.data.invoiceDate).toISOString() : undefined,
      locationType: parsed.data.locationType || undefined,
      usageAmount: parsed.data.unitsUsed !== undefined ? Number(parsed.data.unitsUsed) : undefined,
      invoiceAmount:
        parsed.data.amountBaht !== undefined
          ? Number(parsed.data.amountBaht)
          : parsed.data.estimatedAmount !== undefined
            ? Number(parsed.data.estimatedAmount)
            : undefined,
      estimatedAmount: parsed.data.estimatedAmount !== undefined ? Number(parsed.data.estimatedAmount) : undefined,
      receivedDate: parsed.data.receivedDate ? new Date(parsed.data.receivedDate).toISOString() : undefined,
      sentToDisbursingDate: parsed.data.sentToDisbursingDate ? new Date(parsed.data.sentToDisbursingDate).toISOString() : undefined,
      disbursingReceivedDate: parsed.data.disbursingReceivedDate ? new Date(parsed.data.disbursingReceivedDate).toISOString() : undefined,
      paymentDate: primaryDisb?.paymentDate || undefined,
      paymentDocNumber: primaryDisb?.paymentDocNumber || undefined,
      docType: primaryDisb?.docType || undefined,
      accountCode: primaryDisb?.accountCode || parsed.data.accountCode || undefined,
      budgetCode: primaryDisb?.budgetCode || undefined,
      fundSource:
        disbursementsPayload.length > 0
          ? disbursementsPayload.map((d) => d.fundSource).join(", ")
          : undefined,
      paidAmount: totalPaidFromDisb,
      paymentStatus: parsed.data.paymentStatus,
      invoiceStatus: parsed.data.invoiceStatus || "RECEIVED",
      attachmentInvoice: invoicePath || undefined,
      attachmentReceipt: receiptPath ? receiptPath : (receiptStatus === "NOT_RECEIVED" ? "" : undefined),
      attachmentDirectPayment: primaryDisb?.attachmentDirectPayment || undefined,
      isPendingBillOnly: false,
      depositUnitId: (parsed.data.disbursingType === "หน่วยฝากเบิก" || parsed.data.disbursingType === "หน่วยงานฝากเบิก") ? parsed.data.depositUnitId : undefined,
      disbursements: disbursementsPayload,
    };

    const reqHeaders = await getAuthHeaders();

    const res = await fetch(`${BACKEND_URL}/api/bills`, {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      const errMsg = errJson.detail || errJson.title || "ไม่สามารถบันทึกค่าใช้จ่ายได้";
      if (typeof errMsg === "string" && errMsg.includes("งบประมาณสุทธิคงเหลือไม่เพียงพอ")) {
        const budgetIdx = disbursementsPayload.findIndex((d) => d.fundSource === "งบประมาณ");
        if (budgetIdx >= 0) {
          return {
            success: false,
            error: {
              [`disbursements.${budgetIdx}.paidAmount`]: [errMsg],
            },
          };
        }
      }
      return {
        success: false,
        error: errMsg,
      };
    }

    revalidatePath("/bills");
    revalidatePath("/all-bills");
    revalidatePath("/bill-tracking");
    revalidatePath("/dashboard");
    revalidatePath("/budgets");
    return { success: true };
  } catch (error: unknown) {
    console.error("Error creating bill:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "เกิดข้อผิดพลาดในการบันทึก",
    };
  }
}

export async function updateBill(prevState: unknown, formData: FormData) {
  try {
    const rawData = {
      billId: formData.get("billId")?.toString() || "",
      departmentId: (formData.get("departmentId") as string) || "",
      utilityType: (formData.get("utilityType") as string) || "",
      billingMonth: (formData.get("billingMonth") as string) || "",
      provider: formData.get("provider") || undefined,
      serviceNumber: formData.get("serviceNumber")?.toString() || "",
      serviceBreakdown:
        formData.get("serviceBreakdown")?.toString() || undefined,
      locationType: formData.get("locationType") || undefined,
      amountBaht: formData.get("amountBaht") || undefined,
      estimatedAmount: formData.get("estimatedAmount") || undefined,
      unitsUsed: formData.get("unitsUsed") || undefined,
      documentRef: formData.get("documentRef") || undefined,
      invoiceDate: formData.get("invoiceDate") || undefined,
      receivedDate: formData.get("receivedDate") || undefined,
      invoiceStatus: formData.get("invoiceStatus") || undefined,
      paymentStatus: formData.get("paymentStatus"),
      paymentDate: formData.get("paymentDate") || undefined,
      receiptPaymentDate: formData.get("receiptPaymentDate") || undefined,
      sentToDisbursingDate: formData.get("sentToDisbursingDate") || undefined,
      disbursingReceivedDate:
        formData.get("disbursingReceivedDate") || undefined,
      paymentDocNumber: formData.get("paymentDocNumber") || undefined,
      costCenterCode: formData.get("costCenterCode") || undefined,
      docType: formData.get("docType") || undefined,
      accountCode: formData.get("accountCode") || undefined,
      budgetCode: formData.get("budgetCode") || undefined,
      paidAmount: formData.get("paidAmount") || undefined,
      disbursingType: formData.get("disbursingType") || undefined,
      depositUnitId:
        formData.get("depositUnit") ||
        formData.get("depositUnitId") ||
        undefined,
    };

    const parsed = updateBillSchema.safeParse(rawData);
    const mergedErrors: Record<string, string[]> = parsed.success
      ? {}
      : { ...(parsed.error.flatten().fieldErrors as Record<string, string[]>) };

    const reqHeaders = await getAuthHeaders();

    const existingRes = rawData.billId
      ? await fetch(`${BACKEND_URL}/api/bills/${rawData.billId}`, {
          headers: reqHeaders,
          cache: "no-store",
        })
      : null;
    const existingJson =
      existingRes && existingRes.ok
        ? await existingRes.json().catch(() => ({}))
        : {};
    const existingBill = existingJson?.body || existingJson;

    const paymentStatusVal = String(rawData.paymentStatus || "PENDING");
    const invoiceStatusVal = String(rawData.invoiceStatus || "RECEIVED");
    const invoiceAmountNum =
      rawData.amountBaht !== undefined && rawData.amountBaht !== ""
        ? Number(rawData.amountBaht)
        : undefined;

    const { items: parsedDisbursements, fromJson: disbFromJson } =
      paymentStatusVal === "PAID"
        ? parseDisbursementsFromFormData(formData, {
            paymentDate: rawData.paymentDate as string | undefined,
            budgetCode: rawData.budgetCode as string | undefined,
            paymentDocNumber: rawData.paymentDocNumber as string | undefined,
            docType: rawData.docType as string | undefined,
            accountCode: rawData.accountCode as string | undefined,
            paidAmount: rawData.paidAmount ? Number(rawData.paidAmount) : undefined,
          })
        : { items: [], fromJson: false };

    let disbFiles: (File | null)[] = [];
    let disbExistingUrls: (string | null)[] = [];
    if (paymentStatusVal === "PAID") {
      const disbCheck = validateSplitDisbursements(
        parsedDisbursements,
        invoiceAmountNum,
        rawData.costCenterCode as string | undefined,
        formData,
        disbFromJson,
        existingBill,
      );
      Object.assign(mergedErrors, disbCheck.errors);
      disbFiles = disbCheck.filesByIdx;
      disbExistingUrls = disbCheck.resolvedExistingUrlByIdx;
    }

    const invoiceFile = formData.get("attachmentInvoice") as File | null;
    const receiptFile = formData.get("attachmentReceipt") as File | null;

    if (
      invoiceStatusVal === "RECEIVED" &&
      !existingBill?.attachmentInvoice &&
      (!invoiceFile || invoiceFile.size === 0)
    ) {
      mergedErrors.attachmentInvoice = ["กรุณาแนบไฟล์เอกสารใบแจ้งหนี้"];
    }

    const receiptStatus =
      paymentStatusVal !== "PAID"
        ? "NOT_RECEIVED"
        : ((formData.get("receiptStatus") as string) ||
           (existingBill?.attachmentReceipt ? "RECEIVED" : "NOT_RECEIVED"));

    if (
      receiptStatus === "RECEIVED" &&
      !existingBill?.attachmentReceipt &&
      (!receiptFile || receiptFile.size === 0)
    ) {
      mergedErrors.attachmentReceipt = ["กรุณาแนบไฟล์ใบเสร็จรับเงิน"];
    }

    if (!parsed.success || Object.keys(mergedErrors).length > 0) {
      return {
        success: false,
        error: mergedErrors,
      };
    }

    const [invoicePath, receiptPath, uploadedDisbPaths] = await Promise.all([
      saveFile(invoiceFile),
      saveFile(receiptFile),
      Promise.all(disbFiles.map((f) => saveFile(f))),
    ]);

    const disbursementsPayload =
      parsed.data.paymentStatus === "PAID"
        ? parsedDisbursements.map((item, idx) => ({
            id: item.id || undefined,
            fundSource: item.fundSource,
            paymentDate: item.paymentDate ? new Date(item.paymentDate).toISOString() : undefined,
            costCenterCode: parsed.data.costCenterCode || undefined,
            budgetCode: item.budgetCode || undefined,
            paymentDocNumber: item.paymentDocNumber || undefined,
            docType: item.docType || undefined,
            accountCode: item.accountCode || parsed.data.accountCode || undefined,
            paidAmount: Math.round(item.paidAmount * 100) / 100,
            attachmentDirectPayment:
              uploadedDisbPaths[idx] || disbExistingUrls[idx] || undefined,
            sortOrder: idx,
          }))
        : [];

    const primaryDisb = disbursementsPayload[0];
    const totalPaidFromDisb =
      disbursementsPayload.length > 0
        ? Math.round(
            disbursementsPayload.reduce((acc, d) => acc + d.paidAmount, 0) * 100,
          ) / 100
        : undefined;

    const [yearStr, monthStr] = (parsed.data.billingMonth || "").split("-");
    const billingYear = parseInt(yearStr, 10) || new Date().getFullYear();
    const billingMonth = parseInt(monthStr, 10) || new Date().getMonth() + 1;

    const payload = {
      departmentId: parsed.data.departmentId,
      utilityType: parsed.data.utilityType,
      billingMonth,
      billingYear,
      provider: parsed.data.provider || undefined,
      serviceNumber: parsed.data.serviceNumber || undefined,
      serviceBreakdown: parsed.data.serviceBreakdown || undefined,
      invoiceNumber: parsed.data.documentRef || undefined,
      invoiceDate: parsed.data.invoiceDate ? new Date(parsed.data.invoiceDate).toISOString() : undefined,
      locationType: parsed.data.locationType || undefined,
      usageAmount: parsed.data.unitsUsed !== undefined ? Number(parsed.data.unitsUsed) : undefined,
      invoiceAmount:
        parsed.data.amountBaht !== undefined
          ? Number(parsed.data.amountBaht)
          : parsed.data.estimatedAmount !== undefined
            ? Number(parsed.data.estimatedAmount)
            : undefined,
      estimatedAmount: parsed.data.estimatedAmount !== undefined ? Number(parsed.data.estimatedAmount) : undefined,
      receivedDate: parsed.data.receivedDate ? new Date(parsed.data.receivedDate).toISOString() : undefined,
      sentToDisbursingDate: parsed.data.sentToDisbursingDate ? new Date(parsed.data.sentToDisbursingDate).toISOString() : undefined,
      disbursingReceivedDate: parsed.data.disbursingReceivedDate ? new Date(parsed.data.disbursingReceivedDate).toISOString() : undefined,
      paymentDate: primaryDisb?.paymentDate || undefined,
      paymentDocNumber: primaryDisb?.paymentDocNumber || undefined,
      docType: primaryDisb?.docType || undefined,
      accountCode: primaryDisb?.accountCode || parsed.data.accountCode || undefined,
      budgetCode: primaryDisb?.budgetCode || undefined,
      fundSource:
        disbursementsPayload.length > 0
          ? disbursementsPayload.map((d) => d.fundSource).join(", ")
          : undefined,
      paidAmount: totalPaidFromDisb,
      paymentStatus: parsed.data.paymentStatus,
      invoiceStatus: parsed.data.invoiceStatus || "RECEIVED",
      attachmentInvoice: invoicePath || undefined,
      attachmentReceipt: receiptPath ? receiptPath : (receiptStatus === "NOT_RECEIVED" ? "" : undefined),
      attachmentDirectPayment: primaryDisb?.attachmentDirectPayment || undefined,
      isPendingBillOnly: parsed.data.disbursingType === "หน่วยฝากเบิก" || parsed.data.disbursingType === "หน่วยงานฝากเบิก",
      depositUnitId: (parsed.data.disbursingType === "หน่วยฝากเบิก" || parsed.data.disbursingType === "หน่วยงานฝากเบิก") ? parsed.data.depositUnitId : undefined,
      disbursements: disbursementsPayload,
    };

    const res = await fetch(`${BACKEND_URL}/api/bills/${parsed.data.billId}`, {
      method: "PUT",
      headers: reqHeaders,
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      const errMsg = errJson.detail || errJson.title || "ไม่สามารถอัปเดตบิลค่าใช้จ่ายได้";
      if (typeof errMsg === "string" && errMsg.includes("งบประมาณสุทธิคงเหลือไม่เพียงพอ")) {
        const budgetIdx = disbursementsPayload.findIndex((d) => d.fundSource === "งบประมาณ");
        if (budgetIdx >= 0) {
          return {
            success: false,
            error: {
              [`disbursements.${budgetIdx}.paidAmount`]: [errMsg],
            },
          };
        }
      }
      return {
        success: false,
        error: errMsg,
      };
    }

    revalidatePath("/bills");
    revalidatePath("/all-bills");
    revalidatePath("/bill-tracking");
    revalidatePath("/dashboard");
    revalidatePath("/budgets");
    revalidatePath(`/bills/${parsed.data.billId}`);
    revalidatePath(`/bills/${parsed.data.billId}/edit`);
    return { success: true };
  } catch (error: unknown) {
    console.error("Error updating bill:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "เกิดข้อผิดพลาดในการอัปเดต",
    };
  }
}

export async function getLatestEstimatedAmount(
  serviceNumber: string,
  currentMonth: string,
) {
  try {
    if (!serviceNumber || !currentMonth) return null;

    const [yearStr, monthStr] = currentMonth.split("-");
    const year = parseInt(yearStr, 10);
    const month = parseInt(monthStr, 10);
    if (!year || !month) return null;

    const res = await fetch(
      `${BACKEND_URL}/api/bills/estimated-amount?serviceNumber=${encodeURIComponent(
        serviceNumber,
      )}&month=${month}&year=${year}`,
      { cache: "no-store" },
    );
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    return json?.body !== undefined ? json.body : null;
  } catch (err) {
    console.error("Failed to get latest estimated amount:", err);
    return null;
  }
}

export interface ArchivedBillItem {
  id: string;
  billCode: string;
  departmentId: string;
  departmentName?: string;
  departmentShortName?: string;
  departmentCostCenter?: string;
  departmentType?: string;
  depositUnitId?: string;
  depositUnitName?: string;
  utilityType: string;
  billingMonth: number;
  billingYear: number;
  provider?: string;
  serviceNumber?: string;
  invoiceNumber?: string;
  invoiceAmount: number;
  paymentStatus: string;
  billData?: Record<string, unknown>;
  archivedBy: string;
  archivedByName?: string;
  archiveReason?: string;
  archivedAt: string;
}

export interface BillDeletionLogItem {
  id: string;
  billId: string;
  billCode: string;
  departmentId?: string;
  departmentName?: string;
  utilityType?: string;
  serviceNumber?: string;
  billingMonth?: number;
  billingYear?: number;
  invoiceAmount?: number;
  action: "ARCHIVED" | "RESTORED" | "PERMANENTLY_DELETED" | string;
  reason?: string;
  performedBy: string;
  performedByName?: string;
  createdAt: string;
}

export async function deleteBill(billId: string, reason?: string) {
  try {
    const trimmedReason = reason?.trim() || "";
    if (!trimmedReason) {
      return {
        success: false,
        error: "กรุณาระบุเหตุผลการลบรายการบิล",
      };
    }
    const reqHeaders = await getAuthHeaders();
    const qs = `?reason=${encodeURIComponent(trimmedReason)}`;
    const res = await fetch(`${BACKEND_URL}/api/bills/${billId}${qs}`, {
      method: "DELETE",
      headers: reqHeaders,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return {
        success: false,
        error: err.detail || err.title || "ไม่สามารถย้ายรายการไปเก็บถาวรได้",
      };
    }
    revalidatePath("/bills");
    revalidatePath("/all-bills");
    revalidatePath("/archived-bills");
    revalidatePath("/bill-tracking");
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "เกิดข้อผิดพลาดในการลบ",
    };
  }
}

export async function getArchivedBills(params?: {
  search?: string;
  utilityType?: string;
}): Promise<{ success: boolean; data: ArchivedBillItem[]; error?: string }> {
  try {
    const reqHeaders = await getAuthHeaders();
    const sp = new URLSearchParams();
    if (params?.search) sp.set("search", params.search);
    if (params?.utilityType && params.utilityType !== "ALL") {
      sp.set("utilityType", params.utilityType);
    }
    const qs = sp.toString() ? `?${sp.toString()}` : "";
    const res = await fetch(`${BACKEND_URL}/api/bills/archived${qs}`, {
      headers: reqHeaders,
      cache: "no-store",
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return {
        success: false,
        data: [],
        error: err.detail || err.title || "ไม่สามารถดึงรายการบิลที่เก็บถาวรได้",
      };
    }
    const data = (await res.json()) as ArchivedBillItem[];
    return { success: true, data: Array.isArray(data) ? data : [] };
  } catch (error) {
    return {
      success: false,
      data: [],
      error:
        error instanceof Error ? error.message : "เกิดข้อผิดพลาดในการโหลดข้อมูล",
    };
  }
}

export async function restoreArchivedBill(billId: string): Promise<{
  success: boolean;
  billCode?: string;
  error?: string;
}> {
  try {
    const reqHeaders = await getAuthHeaders();
    const res = await fetch(
      `${BACKEND_URL}/api/bills/archived/${billId}/restore`,
      {
        method: "POST",
        headers: reqHeaders,
      },
    );
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return {
        success: false,
        error:
          err.detail ||
          err.title ||
          "ไม่สามารถกู้คืนรายการบิลได้ (อาจมีบิลซ้ำซ้อนในระบบปัจจุบัน)",
      };
    }
    const body = (await res.json().catch(() => ({}))) as { billCode?: string };
    revalidatePath("/bills");
    revalidatePath("/all-bills");
    revalidatePath("/archived-bills");
    revalidatePath("/bill-tracking");
    return { success: true, billCode: body.billCode };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "เกิดข้อผิดพลาดในการกู้คืน",
    };
  }
}

export async function permanentlyDeleteArchivedBill(
  billId: string,
  reason?: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    const trimmedReason = reason?.trim() || "";
    if (!trimmedReason) {
      return {
        success: false,
        error: "กรุณาระบุเหตุผลการลบถาวร",
      };
    }
    const reqHeaders = await getAuthHeaders();
    const qs = `?reason=${encodeURIComponent(trimmedReason)}`;
    const res = await fetch(
      `${BACKEND_URL}/api/bills/archived/${billId}${qs}`,
      {
        method: "DELETE",
        headers: reqHeaders,
      },
    );
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return {
        success: false,
        error: err.detail || err.title || "ไม่สามารถลบรายการถาวรได้",
      };
    }
    revalidatePath("/archived-bills");
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "เกิดข้อผิดพลาดในการลบถาวร",
    };
  }
}

export async function getBillDeletionLogs(params?: {
  action?: string;
  search?: string;
}): Promise<{ success: boolean; data: BillDeletionLogItem[]; error?: string }> {
  try {
    const reqHeaders = await getAuthHeaders();
    const sp = new URLSearchParams();
    if (params?.action && params.action !== "ALL") sp.set("action", params.action);
    if (params?.search) sp.set("search", params.search);
    const qs = sp.toString() ? `?${sp.toString()}` : "";
    const res = await fetch(`${BACKEND_URL}/api/bills/deletion-logs${qs}`, {
      headers: reqHeaders,
      cache: "no-store",
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return {
        success: false,
        data: [],
        error: err.detail || err.title || "ไม่สามารถโหลดประวัติการลบได้",
      };
    }
    const data = (await res.json()) as BillDeletionLogItem[];
    return { success: true, data: Array.isArray(data) ? data : [] };
  } catch (error) {
    return {
      success: false,
      data: [],
      error:
        error instanceof Error ? error.message : "เกิดข้อผิดพลาดในการโหลดประวัติ",
    };
  }
}

export async function markBillAsReviewed(billId: string, isReviewed: boolean) {
  try {
    const reqHeaders = await getAuthHeaders();
    const res = await fetch(`${BACKEND_URL}/api/bills/${billId}/review`, {
      method: "PUT",
      headers: reqHeaders,
      body: JSON.stringify({ isReviewed }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return { success: false, error: err.detail || err.title || "ไม่สามารถบันทึกการตรวจสอบได้" };
    }
    revalidatePath("/bills");
    revalidatePath("/all-bills");
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "เกิดข้อผิดพลาดในการตรวจสอบ",
    };
  }
}

export async function getBillLogs(billId: string) {
  try {
    const reqHeaders = await getAuthHeaders();
    const res = await fetch(`${BACKEND_URL}/api/bills/${billId}/logs`, {
      headers: reqHeaders,
      cache: "no-store",
    });
    if (!res.ok) return [];
    const json = await res.json();
    if (Array.isArray(json)) return json;
    if (Array.isArray(json.body)) return json.body;
    return [];
  } catch {
    return [];
  }
}

