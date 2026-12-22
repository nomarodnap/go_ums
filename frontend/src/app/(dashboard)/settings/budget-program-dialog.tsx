"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { getCurrentThaiFiscalYearBE } from "@/lib/budget-excel-parser";
import {
  type BudgetProgram,
  type BudgetProgramType,
  useCreateBudgetProgram,
  useUpdateBudgetProgram,
} from "@/lib/api/budget-allocation-hooks";

const PROGRAM_TYPES: BudgetProgramType[] = ["แผนงาน", "ผลผลิต", "โครงการ", "กิจกรรม"];

function extractErrorMessage(err: unknown): string {
  if (err && typeof err === "object") {
    const rec = err as Record<string, unknown>;
    if (rec.data && typeof rec.data === "object") {
      const data = rec.data as Record<string, unknown>;
      if (typeof data.detail === "string" && data.detail.trim()) return data.detail;
      if (typeof data.message === "string" && data.message.trim()) return data.message;
    }
    if (typeof rec.detail === "string" && rec.detail.trim()) return rec.detail;
    if (typeof rec.message === "string" && rec.message.trim()) return rec.message;
  }
  return err instanceof Error && err.message ? err.message : "เกิดข้อผิดพลาดในการบันทึกข้อมูล";
}

export function BudgetProgramDialog({
  open,
  onOpenChange,
  programToEdit,
  defaultFiscalYear,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  programToEdit?: BudgetProgram | null;
  defaultFiscalYear?: number;
  onSaved?: (saved: BudgetProgram) => void;
}) {
  const currentFY = useMemo(() => getCurrentThaiFiscalYearBE(), []);
  const yearOptions = useMemo(
    () => [currentFY + 1, currentFY, currentFY - 1, currentFY - 2, currentFY - 3, currentFY - 4],
    [currentFY],
  );

  const [fiscalYear, setFiscalYear] = useState<number>(defaultFiscalYear || currentFY);
  const [programType, setProgramType] = useState<BudgetProgramType>("โครงการ");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [nameError, setNameError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  const createMutation = useCreateBudgetProgram();
  const updateMutation = useUpdateBudgetProgram();
  const isPending = createMutation.isPending || updateMutation.isPending;

  useEffect(() => {
    if (open) {
      if (programToEdit) {
        setFiscalYear(programToEdit.fiscalYear || currentFY);
        setProgramType(programToEdit.programType);
        setName(programToEdit.name);
        setDescription(programToEdit.description || "");
        setIsActive(programToEdit.isActive);
      } else {
        setFiscalYear(defaultFiscalYear || currentFY);
        setProgramType("โครงการ");
        setName("โครงการ");
        setDescription("");
        setIsActive(true);
      }
      setNameError(null);
      setTouched(false);
    }
  }, [open, programToEdit, defaultFiscalYear, currentFY]);

  const validateName = (typeVal: BudgetProgramType, rawName: string): string | null => {
    const trimmed = rawName.trim();
    if (!trimmed) {
      return `กรุณาระบุชื่อที่ขึ้นต้นด้วยคำว่า "${typeVal}"`;
    }
    if (!trimmed.startsWith(typeVal)) {
      return `ชื่อต้องขึ้นต้นด้วยคำว่า "${typeVal}" เพื่อให้ตรงกับรูปแบบในไฟล์ Excel`;
    }
    if (trimmed.slice(typeVal.length).trim().length === 0) {
      return `กรุณาระบุชื่อรายละเอียดต่อท้ายคำว่า "${typeVal}"`;
    }
    return null;
  };

  const handleTypeChange = (nextType: BudgetProgramType) => {
    setProgramType(nextType);
    const trimmed = name.trim();
    const matchedPrefix = PROGRAM_TYPES.find((p) => trimmed.startsWith(p));
    let nextName = trimmed;
    if (!trimmed) {
      nextName = nextType;
    } else if (matchedPrefix) {
      nextName = nextType + trimmed.slice(matchedPrefix.length);
    } else {
      nextName = nextType + trimmed;
    }
    setName(nextName);
    if (touched) {
      setNameError(validateName(nextType, nextName));
    }
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setTouched(true);
    const errMsg = validateName(programType, name);
    if (errMsg) {
      setNameError(errMsg);
      return;
    }

    try {
      let saved: BudgetProgram;
      if (programToEdit) {
        saved = await updateMutation.mutateAsync({
          id: programToEdit.id,
          data: {
            fiscalYear,
            programType,
            name: name.trim(),
            description: description.trim(),
            isActive,
          },
        });
        toast.success("แก้ไขแผนงาน/ผลผลิต/โครงการ/กิจกรรมเรียบร้อยแล้ว");
      } else {
        saved = await createMutation.mutateAsync({
          fiscalYear,
          programType,
          name: name.trim(),
          description: description.trim() || undefined,
          isActive,
        });
        toast.success("เพิ่มแผนงาน/ผลผลิต/โครงการ/กิจกรรมลงฐานข้อมูลเรียบร้อยแล้ว");
      }
      onSaved?.(saved);
      onOpenChange(false);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>
            {programToEdit
              ? "แก้ไขแผนงาน/ผลผลิต/โครงการ/กิจกรรม"
              : "เพิ่มแผนงาน/ผลผลิต/โครงการ/กิจกรรม"}
          </DialogTitle>
          <DialogDescription>
            ลงทะเบียนชื่อแผนงาน ผลผลิต โครงการ หรือกิจกรรมไว้ในฐานข้อมูล เพื่อใช้จับคู่กับคอลัมน์แรกในไฟล์ Excel จัดสรรงบประมาณ
          </DialogDescription>
        </DialogHeader>

        <form noValidate onSubmit={handleSubmit} className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="program-fiscal-year">
              ปีงบประมาณ (พ.ศ.) <span className="text-destructive" aria-hidden="true">*</span>
            </Label>
            <Select
              value={String(fiscalYear)}
              onValueChange={(val) => {
                if (val) setFiscalYear(parseInt(val, 10));
              }}
            >
              <SelectTrigger id="program-fiscal-year" className="w-full sm:w-[180px]">
                <SelectValue>{`พ.ศ. ${fiscalYear}`}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {yearOptions.map((yr) => (
                  <SelectItem key={yr} value={String(yr)}>
                    พ.ศ. {yr}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium leading-none">
              ประเภท <span className="text-destructive" aria-hidden="true">*</span>
            </legend>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              {PROGRAM_TYPES.map((typeOption) => {
                const selected = programType === typeOption;
                const radioId = `program-type-${typeOption}`;
                return (
                  <label
                    key={typeOption}
                    htmlFor={radioId}
                    className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                      selected
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-border/70 bg-background hover:bg-muted/50 text-foreground"
                    }`}
                  >
                    <input
                      id={radioId}
                      type="radio"
                      name="programType"
                      value={typeOption}
                      checked={selected}
                      onChange={() => handleTypeChange(typeOption)}
                      className="accent-primary"
                    />
                    <span>{typeOption}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div className="space-y-1.5">
            <Label htmlFor="program-name">
              ชื่อเต็ม ({programType}) <span className="text-destructive" aria-hidden="true">*</span>
            </Label>
            <Input
              id="program-name"
              name="name"
              value={name}
              required
              aria-invalid={Boolean(nameError)}
              aria-describedby={nameError ? "program-name-error program-name-help" : "program-name-help"}
              placeholder={`เช่น ${programType}พัฒนาเกษตรกรรมยั่งยืน`}
              onChange={(e) => {
                setName(e.target.value);
                if (nameError && !validateName(programType, e.target.value)) {
                  setNameError(null);
                }
              }}
              onBlur={() => {
                setTouched(true);
                setNameError(validateName(programType, name));
              }}
              className={nameError ? "border-rose-500 focus-visible:ring-rose-500/30" : ""}
            />
            <p id="program-name-help" className="text-xs text-muted-foreground">
              ชื่อต้องขึ้นต้นด้วยคำว่า &quot;{programType}&quot; ให้ตรงกับชื่อในไฟล์ Excel
            </p>
            {nameError && (
              <p id="program-name-error" role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                {nameError}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="program-description">คำอธิบาย / หมายเหตุ (ไม่บังคับ)</Label>
            <Textarea
              id="program-description"
              name="description"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="รายละเอียดเพิ่มเติมหรือรหัสอ้างอิงภายใน..."
            />
          </div>

          <div className="flex items-center gap-2 pt-1">
            <input
              id="program-active"
              name="isActive"
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="size-4 accent-primary rounded cursor-pointer"
            />
            <Label htmlFor="program-active" className="text-sm font-normal cursor-pointer">
              เปิดใช้งาน (อนุญาตให้จับคู่นำเข้าจากไฟล์ Excel)
            </Label>
          </div>

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isPending}>
              ยกเลิก
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? "กำลังบันทึก..." : programToEdit ? "บันทึกการแก้ไข" : "เพิ่มลงฐานข้อมูล"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
