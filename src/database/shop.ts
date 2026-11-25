import { cleanText, InputError, record } from "./catalogue.js";

export interface HoursPeriod { open: string; close: string }
export type Day = "0" | "1" | "2" | "3" | "4" | "5" | "6";
export type Hours = Partial<Record<Day, HoursPeriod[]>>;

export interface ShopSettings {
  name: string;
  address: string;
  whatsapp: string;
  emergencyContact: string;
  privacyPt: string;
  privacyEn: string;
  showExactStock: boolean;
  hours: Hours;
  holidays: string[];
  retentionDays: number;
}

export interface ShopInfo extends ShopSettings { openNow: boolean | null }

export const defaultSettings: ShopSettings = {
  name: "",
  address: "",
  whatsapp: "",
  emergencyContact: "",
  privacyPt: "",
  privacyEn: "",
  showExactStock: false,
  hours: {},
  holidays: [],
  retentionDays: 30,
};

const DAYS = ["0", "1", "2", "3", "4", "5", "6"] as const;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function shopSettings(source: unknown): ShopSettings {
  const value = record(source);
  const hours: Hours = {};
  for (const [day, periods] of Object.entries(record(value.hours))) {
    if (!DAYS.includes(day as Day) || !Array.isArray(periods) || periods.length > 6) {
      throw new InputError("invalid_hours");
    }
    const sorted = periods.map((entry) => {
      const period = record(entry);
      const open = cleanText(period.open, 5);
      const close = cleanText(period.close, 5);
      if (!TIME.test(open) || (!TIME.test(close) && close !== "24:00") || close <= open) {
        throw new InputError("invalid_hours");
      }
      return { open, close };
    }).sort((left, right) => left.open.localeCompare(right.open));
    if (sorted.some((period, index) => index > 0 && period.open < sorted[index - 1].close)) {
      throw new InputError("invalid_hours");
    }
    hours[day as Day] = sorted;
  }
  if (!Array.isArray(value.holidays) || value.holidays.length > 365) throw new InputError("invalid_holidays");
  const holidays = value.holidays.map((date) => {
    if (typeof date !== "string" || !DATE.test(date)) throw new InputError("invalid_holidays");
    const parsed = new Date(date + "T00:00:00Z");
    if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== date) {
      throw new InputError("invalid_holidays");
    }
    return date;
  });
  if (typeof value.showExactStock !== "boolean") throw new InputError("invalid_input");
  const retentionDays = value.retentionDays;
  if (typeof retentionDays !== "number" || !Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 365) {
    throw new InputError("invalid_retention");
  }
  const whatsapp = cleanText(value.whatsapp, 40).replace(/[+() .-]/g, "");
  if (whatsapp && !/^[1-9]\d{7,14}$/.test(whatsapp)) throw new InputError("invalid_whatsapp");
  return {
    name: cleanText(value.name, 100),
    address: cleanText(value.address, 300),
    whatsapp,
    emergencyContact: cleanText(value.emergencyContact, 300),
    privacyPt: cleanText(value.privacyPt, 3000),
    privacyEn: cleanText(value.privacyEn, 3000),
    showExactStock: value.showExactStock,
    hours,
    holidays: [...new Set(holidays)].sort(),
    retentionDays,
  };
}

const saoPaulo = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function openNow(settings: ShopSettings, now: Date): boolean | null {
  const parts = Object.fromEntries(saoPaulo.formatToParts(now).map(({ type, value }) => [type, value]));
  const date = [parts.year, parts.month, parts.day].join("-");
  if (settings.holidays.includes(date)) return false;
  if (!Object.keys(settings.hours).length) return null;
  const day = String(new Date(date + "T00:00:00Z").getUTCDay()) as Day;
  const time = parts.hour + ":" + parts.minute;
  return (settings.hours[day] ?? []).some((period) => time >= period.open && time < period.close);
}
