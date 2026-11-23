export interface AppointmentForm {
  warehouseId: string;
  dockCode: string;
  startsAt: string;
  endsAt: string;
  carrierName: string;
  waybillNo: string;
}

export type AppointmentIssue = "warehouse" | "dock" | "start" | "end" | "range" | null;

export const EMPTY_APPOINTMENT_FORM: AppointmentForm = {
  warehouseId: "",
  dockCode: "",
  startsAt: "",
  endsAt: "",
  carrierName: "",
  waybillNo: "",
};

export function appointmentIssue(form: AppointmentForm): AppointmentIssue {
  if (!form.warehouseId) return "warehouse";
  if (!form.dockCode.trim()) return "dock";
  if (!form.startsAt) return "start";
  if (!form.endsAt) return "end";
  const start = new Date(form.startsAt).getTime();
  const end = new Date(form.endsAt).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || start >= end) return "range";
  return null;
}

export function appointmentInput(form: AppointmentForm) {
  return {
    warehouseId: form.warehouseId,
    dockCode: form.dockCode.trim(),
    startsAt: new Date(form.startsAt).toISOString(),
    endsAt: new Date(form.endsAt).toISOString(),
    carrierName: form.carrierName.trim() || undefined,
    waybillNo: form.waybillNo.trim() || undefined,
  };
}
