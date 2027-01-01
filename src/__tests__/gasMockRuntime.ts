/// <reference types="node" />
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const GAS_FILES = ['Setup.gs', 'SheetProtection.gs', 'Migrasi.gs', 'CoreSpreadsheet.gs', 'AuditLog.gs', 'ApiMeterPhotos.gs', 'ApiSharedHelpers.gs', 'CashReconciliation.gs', 'PhotoCleanupQueue.gs', 'DriveStorage.gs', 'MeterOperations.gs', 'PaymentOperations.gs', 'PaymentAdjustments.gs', 'PeriodManagement.gs', 'SpreadsheetDialogs.gs', 'SpreadsheetMaintenance.gs', 'DailyBackup.gs', 'Code.gs', 'ApiAuth.gs', 'ApiSessionManagement.gs', 'ApiLoginProtection.gs', 'ApiPasswordSecurity.gs', 'ApiUserManagement.gs', 'ApiCustomers.gs', 'ApiSync.gs', 'ApiDriveBackup.gs', 'ApiSettings.gs', 'ApiRevisionRequests.gs', 'ApiTransactions.gs', 'ApiDataConsistency.gs', 'ApiResponseCache.gs', 'ApiReports.gs', 'ApiReadRoutes.gs', 'ApiAdminMaintenance.gs', 'Api.gs', 'ApiRouting.gs'] as const;

export interface MockProtection {
  warningOnly: boolean;
  description: string;
  setWarningOnly(flag: boolean): MockProtection;
  isWarningOnly(): boolean;
  setDescription(desc: string): MockProtection;
  getDescription(): string;
}

export interface MockBlob {
  getBytes(): number[];
  getContentType(): string;
  getName(): string;
  getDataAsString(charset?: string): string;
  setName(name: string): MockBlob;
}

export interface MockDriveFile {
  id: string;
  name: string;
  trashed: boolean;
  access: string;
  permission: string;
  mimeType: string;
  bytes: number[];
  spreadsheetId?: string;
  parentFolderId?: string;
  createdAt: Date;
  getId(): string;
  getName(): string;
  setName(name: string): MockDriveFile;
  getMimeType(): string;
  getSize(): number;
  getBlob(): MockBlob;
  getDateCreated(): Date;
  getLastUpdated(): Date;
  setSharing(access: string, permission: string): MockDriveFile;
  getSharingAccess(): string;
  getSharingPermission(): string;
  setTrashed(flag: boolean): MockDriveFile;
  isTrashed(): boolean;
  makeCopy(newName: string, destination?: MockDriveFolder): MockDriveFile;
  moveTo(destination: MockDriveFolder): MockDriveFile;
  getParents(): MockIterator<MockDriveFolder>;
  getUrl(): string;
}

export interface MockDriveFolder {
  id: string;
  name: string;
  parentId?: string;
  trashed?: boolean;
  getId(): string;
  getName(): string;
  isTrashed(): boolean;
  setTrashed(flag: boolean): MockDriveFolder;
  getFolders(): MockIterator<MockDriveFolder>;
  getFoldersByName(name: string): MockIterator<MockDriveFolder>;
  createFolder(name: string): MockDriveFolder;
  createFile(blob: MockBlob): MockDriveFile;
  getFiles(): MockIterator<MockDriveFile>;
  getFilesByName(name: string): MockIterator<MockDriveFile>;
  searchFiles(query: string): MockIterator<MockDriveFile>;
}

export interface MockIterator<T> {
  hasNext(): boolean;
  next(): T;
}

export interface MockTrigger {
  handler: string;
  everyDaysValue?: number;
  atHourValue?: number;
  getHandlerFunction(): string;
}

function makeIterator<T>(items: T[]): MockIterator<T> {
  let idx = 0;
  return {
    hasNext: () => idx < items.length,
    next: () => {
      if (idx >= items.length) {
        throw new Error('Iterator exhausted');
      }
      return items[idx++];
    }
  };
}

function colLettersToIndex(letters: string): number {
  let acc = 0;
  const clean = letters.replace(/\$/g, '').toUpperCase();
  for (let i = 0; i < clean.length; i++) {
    acc = acc * 26 + (clean.charCodeAt(i) - 64);
  }
  return acc;
}

function parseA1(a1: string): { r1: number; c1: number; r2: number; c2: number } {
  const clean = a1.trim().replace(/^'[^']*'!/, '').replace(/^[A-Za-z0-9_]+!/, '');
  const fullColMatch = /^\$?([A-Z]+):\$?([A-Z]+)$/i.exec(clean);
  if (fullColMatch) {
    return {
      r1: 1,
      c1: colLettersToIndex(fullColMatch[1]),
      r2: 1000,
      c2: colLettersToIndex(fullColMatch[2])
    };
  }
  const match = /^\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)(?:\$?(\d+))?)?$/i.exec(clean);
  if (!match) {
    throw new Error(`Unsupported A1 notation: ${a1}`);
  }
  const c1 = colLettersToIndex(match[1]);
  const r1 = Number(match[2]);
  const c2 = match[3] ? colLettersToIndex(match[3]) : c1;
  const r2 = match[4] ? Number(match[4]) : match[3] ? 1000 : r1;
  return { r1, c1, r2, c2 };
}

function splitTopLevelArgs(expr: string, sep = ';'): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inStr = false;
  let inSheetQuote = false;
  let buf = '';
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (inStr) {
      buf += ch;
      if (ch === '"') {
        if (expr[i + 1] === '"') {
          buf += '"';
          i++;
        } else {
          inStr = false;
        }
      }
      continue;
    }
    if (inSheetQuote) {
      buf += ch;
      if (ch === "'") inSheetQuote = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      buf += ch;
      continue;
    }
    if (ch === "'") {
      inSheetQuote = true;
      buf += ch;
      continue;
    }
    if (ch === '(') {
      depth++;
      buf += ch;
      continue;
    }
    if (ch === ')') {
      depth--;
      buf += ch;
      continue;
    }
    if (ch === sep && depth === 0) {
      parts.push(buf.trim());
      buf = '';
      continue;
    }
    buf += ch;
  }
  if (buf.trim() !== '' || expr.endsWith(sep)) {
    parts.push(buf.trim());
  }
  return parts;
}

function findMatchingParen(str: string, openIdx: number): number {
  let depth = 0;
  let inStr = false;
  let inSheetQuote = false;
  for (let i = openIdx; i < str.length; i++) {
    const ch = str[i];
    if (inStr) {
      if (ch === '"') {
        if (str[i + 1] === '"') i++;
        else inStr = false;
      }
      continue;
    }
    if (inSheetQuote) {
      if (ch === "'") inSheetQuote = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "'") inSheetQuote = true;
    else if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function toNumber(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === '' || v === null || v === undefined) return 0;
  const n = Number(String(v).trim());
  if (!Number.isFinite(n)) throw new Error('#VALUE!');
  return n;
}

function isErrorString(v: unknown): boolean {
  return typeof v === 'string' && /^#(ERROR!|REF!|VALUE!|NAME\?|N\/A|DIV\/0!)$/.test(v);
}

const MONTH_NAME_MAP: Record<string, number> = {
  januari: 1, jan: 1, january: 1,
  februari: 2, feb: 2, february: 2,
  maret: 3, mar: 3, march: 3,
  april: 4, apr: 4,
  mei: 5, may: 5,
  juni: 6, jun: 6, june: 6,
  juli: 7, jul: 7, july: 7,
  agustus: 8, agu: 8, ags: 8, aug: 8, august: 8,
  september: 9, sep: 9, sept: 9,
  oktober: 10, okt: 10, oct: 10, october: 10,
  november: 11, nov: 11, nopember: 11,
  desember: 12, des: 12, dec: 12, december: 12
};

function formatDateTz(dateInput: Date | string | number, tz: string, fmt: string): string {
  const dt = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(dt.getTime())) return '';
  let offsetMs = 0;
  if (tz === 'Asia/Jakarta' || tz === 'GMT+7' || tz === 'WIB') {
    offsetMs = 7 * 60 * 60 * 1000;
  }
  const shifted = new Date(dt.getTime() + offsetMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const Y = shifted.getUTCFullYear();
  const M = pad(shifted.getUTCMonth() + 1);
  const D = pad(shifted.getUTCDate());
  const h = pad(shifted.getUTCHours());
  const m = pad(shifted.getUTCMinutes());
  const s = pad(shifted.getUTCSeconds());
  if (fmt === 'yyyy-MM-dd HH:mm:ss') return `${Y}-${M}-${D} ${h}:${m}:${s}`;
  if (fmt === 'yyyyMMdd-HHmmss') return `${Y}${M}${D}-${h}${m}${s}`;
  if (fmt === 'yyyyMMdd') return `${Y}${M}${D}`;
  if (fmt === 'yyyy-MM') return `${Y}-${M}`;
  if (fmt === 'yyyy-MM-dd') return `${Y}-${M}-${D}`;
  if (fmt === 'MM-yyyy') return `${M}-${Y}`;
  if (fmt === 'HH:mm:ss') return `${h}:${m}:${s}`;
  return dt.toISOString();
}

export class MockSheet {
  name: string;
  ss: MockSpreadsheet;
  values: any[][];
  formulas: string[][];
  formats: string[][];
  protections: MockProtection[] = [];
  maxRows: number;
  maxCols: number;
  tabColor = '';
  frozenRows = 0;
  colWidths: Record<number, number> = {};

  constructor(ss: MockSpreadsheet, name: string, maxRows = 100, maxCols = 16) {
    this.ss = ss;
    this.name = name;
    this.maxRows = maxRows;
    this.maxCols = maxCols;
    this.values = [];
    this.formulas = [];
    this.formats = [];
  }

  getName(): string {
    return this.name;
  }

  setName(name: string): this {
    this.ss.renameSheet(this.name, name);
    this.name = name;
    return this;
  }

  setTabColor(color: string): this {
    this.tabColor = color;
    return this;
  }

  getMaxRows(): number {
    return Math.max(this.maxRows, this.values.length, this.formulas.length);
  }

  getMaxColumns(): number {
    return Math.max(this.maxCols, this.getLastColumn());
  }

  insertRowsAfter(_after: number, howMany: number): this {
    this.maxRows = this.getMaxRows() + Math.max(0, howMany);
    return this;
  }

  insertColumnsAfter(_after: number, howMany: number): this {
    this.maxCols = this.getMaxColumns() + Math.max(0, howMany);
    return this;
  }

  setColumnWidth(col: number, width: number): this {
    this.colWidths[col] = width;
    return this;
  }

  setFrozenRows(count: number): this {
    this.frozenRows = count;
    return this;
  }

  setRowHeight(_row: number, _height: number): this {
    return this;
  }

  ensureCell(r: number, c: number): void {
    if (r > this.maxRows) this.maxRows = r;
    if (c > this.maxCols) this.maxCols = c;
    while (this.values.length < r) this.values.push([]);
    while (this.values[r - 1].length < c) this.values[r - 1].push('');
    while (this.formulas.length < r) this.formulas.push([]);
    while (this.formulas[r - 1].length < c) this.formulas[r - 1].push('');
    while (this.formats.length < r) this.formats.push([]);
    while (this.formats[r - 1].length < c) this.formats[r - 1].push('');
  }

  getLastRow(): number {
    let last = 0;
    const total = Math.max(this.values.length, this.formulas.length);
    for (let r = 0; r < total; r++) {
      const vr = this.values[r] || [];
      const fr = this.formulas[r] || [];
      const cols = Math.max(vr.length, fr.length);
      for (let c = 0; c < cols; c++) {
        const v = vr[c];
        const f = fr[c];
        if ((v !== '' && v !== undefined && v !== null) || (f && f.trim() !== '')) {
          last = r + 1;
          break;
        }
      }
    }
    return last;
  }

  getLastColumn(): number {
    let last = 0;
    const total = Math.max(this.values.length, this.formulas.length);
    for (let r = 0; r < total; r++) {
      const vr = this.values[r] || [];
      const fr = this.formulas[r] || [];
      const cols = Math.max(vr.length, fr.length);
      for (let c = 0; c < cols; c++) {
        const v = vr[c];
        const f = fr[c];
        if ((v !== '' && v !== undefined && v !== null) || (f && f.trim() !== '')) {
          if (c + 1 > last) last = c + 1;
        }
      }
    }
    return last;
  }

  clear(): this {
    this.values = [];
    this.formulas = [];
    this.formats = [];
    return this;
  }

  appendRow(row: any[]): this {
    const targetRow = this.getLastRow() + 1;
    for (let c = 0; c < row.length; c++) {
      this.setRawCell(targetRow, c + 1, row[c]);
    }
    return this;
  }

  insertRowBefore(row: number): this {
    const idx = Math.max(0, Math.floor(row) - 1);
    while (this.values.length < idx) this.values.push([]);
    while (this.formulas.length < idx) this.formulas.push([]);
    while (this.formats.length < idx) this.formats.push([]);
    this.values.splice(idx, 0, []);
    this.formulas.splice(idx, 0, []);
    this.formats.splice(idx, 0, []);
    this.maxRows = this.getMaxRows() + 1;
    return this;
  }

  deleteRow(row: number): this {
    const idx = Math.floor(row) - 1;
    if (idx < 0) return this;
    if (idx < this.values.length) this.values.splice(idx, 1);
    if (idx < this.formulas.length) this.formulas.splice(idx, 1);
    if (idx < this.formats.length) this.formats.splice(idx, 1);
    return this;
  }

  setRawCell(r: number, c: number, val: any): void {
    this.ensureCell(r, c);
    if (typeof val === 'string' && val.startsWith('=')) {
      this.formulas[r - 1][c - 1] = val;
      this.values[r - 1][c - 1] = '';
    } else {
      this.formulas[r - 1][c - 1] = '';
      this.values[r - 1][c - 1] = val === undefined || val === null ? '' : val;
    }
  }

  getCellValue(r: number, c: number, visited?: Set<string>): any {
    const formula = this.formulas[r - 1]?.[c - 1];
    if (formula && formula.startsWith('=')) {
      const key = `${this.name}!${r}:${c}`;
      const seen = visited ? new Set(visited) : new Set<string>();
      if (seen.has(key)) return '#REF!';
      seen.add(key);
      return this.ss.evaluateFormula(this, formula.slice(1), r, c, seen);
    }
    const raw = this.values[r - 1]?.[c - 1];
    return raw === undefined || raw === null ? '' : raw;
  }

  getRange(a1OrRow: string | number, col?: number, numRows?: number, numCols?: number) {
    let r1: number, c1: number, nr: number, nc: number;
    if (typeof a1OrRow === 'string') {
      const parsed = parseA1(a1OrRow);
      r1 = parsed.r1;
      c1 = parsed.c1;
      nr = parsed.r2 - parsed.r1 + 1;
      nc = parsed.c2 - parsed.c1 + 1;
    } else {
      r1 = a1OrRow;
      c1 = col || 1;
      nr = numRows || 1;
      nc = numCols || 1;
    }

    const sheet = this;
    const rangeObj: any = {
      getRow: () => r1,
      getColumn: () => c1,
      getNumRows: () => nr,
      getNumColumns: () => nc,
      getValue: () => sheet.getCellValue(r1, c1),
      getValues: () => {
        const out: any[][] = [];
        for (let r = 0; r < nr; r++) {
          const line: any[] = [];
          for (let c = 0; c < nc; c++) {
            line.push(sheet.getCellValue(r1 + r, c1 + c));
          }
          out.push(line);
        }
        return out;
      },
      getFormula: () => sheet.formulas[r1 - 1]?.[c1 - 1] || '',
      getFormulas: () => {
        const out: string[][] = [];
        for (let r = 0; r < nr; r++) {
          const line: string[] = [];
          for (let c = 0; c < nc; c++) {
            line.push(sheet.formulas[r1 + r - 1]?.[c1 + c - 1] || '');
          }
          out.push(line);
        }
        return out;
      },
      setValue: (v: any) => {
        for (let r = 0; r < nr; r++) {
          for (let c = 0; c < nc; c++) {
            sheet.setRawCell(r1 + r, c1 + c, v);
          }
        }
        return rangeObj;
      },
      setValues: (vals: any[][]) => {
        for (let r = 0; r < vals.length; r++) {
          for (let c = 0; c < vals[r].length; c++) {
            sheet.setRawCell(r1 + r, c1 + c, vals[r][c]);
          }
        }
        return rangeObj;
      },
      setFormula: (f: string) => {
        sheet.ensureCell(r1, c1);
        sheet.formulas[r1 - 1][c1 - 1] = f;
        sheet.values[r1 - 1][c1 - 1] = '';
        return rangeObj;
      },
      setFormulas: (fsArr: string[][]) => {
        for (let r = 0; r < fsArr.length; r++) {
          for (let c = 0; c < fsArr[r].length; c++) {
            sheet.ensureCell(r1 + r, c1 + c);
            sheet.formulas[r1 + r - 1][c1 + c - 1] = fsArr[r][c] || '';
            sheet.values[r1 + r - 1][c1 + c - 1] = '';
          }
        }
        return rangeObj;
      },
      setNumberFormat: (fmt: string) => {
        for (let r = 0; r < nr; r++) {
          for (let c = 0; c < nc; c++) {
            sheet.ensureCell(r1 + r, c1 + c);
            sheet.formats[r1 + r - 1][c1 + c - 1] = fmt;
          }
        }
        return rangeObj;
      },
      setNumberFormats: (fmtsArr: string[][]) => {
        for (let r = 0; r < nr; r++) {
          for (let c = 0; c < nc; c++) {
            sheet.ensureCell(r1 + r, c1 + c);
            sheet.formats[r1 + r - 1][c1 + c - 1] = (fmtsArr[r] && fmtsArr[r][c]) || '';
          }
        }
        return rangeObj;
      },
      getNumberFormat: () => {
        sheet.ensureCell(r1, c1);
        return sheet.formats[r1 - 1]?.[c1 - 1] || '';
      },
      getNumberFormats: () => {
        const out: string[][] = [];
        for (let r = 0; r < nr; r++) {
          const rowOut: string[] = [];
          for (let c = 0; c < nc; c++) {
            sheet.ensureCell(r1 + r, c1 + c);
            rowOut.push(sheet.formats[r1 + r - 1]?.[c1 + c - 1] || '');
          }
          out.push(rowOut);
        }
        return out;
      },
      clearContent: () => {
        for (let r = 0; r < nr; r++) {
          for (let c = 0; c < nc; c++) {
            if (sheet.values[r1 + r - 1]) sheet.values[r1 + r - 1][c1 + c - 1] = '';
            if (sheet.formulas[r1 + r - 1]) sheet.formulas[r1 + r - 1][c1 + c - 1] = '';
          }
        }
        return rangeObj;
      },
      merge: () => rangeObj,
      setFontWeight: () => rangeObj,
      setFontSize: () => rangeObj,
      setBackground: () => rangeObj,
      setFontColor: () => rangeObj,
      setHorizontalAlignment: () => rangeObj,
      setVerticalAlignment: () => rangeObj,
      setWrap: () => rangeObj,
      setBorder: () => rangeObj
    };
    return rangeObj;
  }

  getDataRange() {
    const lr = Math.max(1, this.getLastRow());
    const lc = Math.max(1, this.getLastColumn());
    return this.getRange(1, 1, lr, lc);
  }

  copyTo(targetSs: MockSpreadsheet): MockSheet {
    let baseName = `Copy of ${this.name}`;
    let candidate = baseName;
    let suffix = 1;
    while (targetSs.getSheetByName(candidate)) {
      candidate = `${baseName} (${suffix++})`;
    }
    const copy = targetSs.insertSheet(candidate);
    copy.maxRows = this.maxRows;
    copy.maxCols = this.maxCols;
    copy.values = this.values.map(r => r.slice());
    copy.formulas = this.formulas.map(r => r.slice());
    copy.formats = this.formats.map(r => r.slice());
    return copy;
  }

  getProtections(_type?: string): MockProtection[] {
    return this.protections.slice();
  }

  protect(): MockProtection {
    const prot: MockProtection = {
      warningOnly: false,
      description: '',
      setWarningOnly(flag: boolean) {
        this.warningOnly = Boolean(flag);
        return this;
      },
      isWarningOnly() {
        return this.warningOnly;
      },
      setDescription(desc: string) {
        this.description = desc;
        return this;
      },
      getDescription() {
        return this.description;
      }
    };
    this.protections.push(prot);
    return prot;
  }

  cloneInto(targetSs: MockSpreadsheet): MockSheet {
    const cloned = new MockSheet(targetSs, this.name, this.maxRows, this.maxCols);
    cloned.values = this.values.map(r => r.slice());
    cloned.formulas = this.formulas.map(r => r.slice());
    cloned.formats = this.formats.map(r => r.slice());
    cloned.tabColor = this.tabColor;
    cloned.frozenRows = this.frozenRows;
    cloned.protections = this.protections.map(p => ({ ...p }));
    return cloned;
  }
}

export class MockSpreadsheet {
  id: string;
  sheets = new Map<string, MockSheet>();

  constructor(id: string) {
    this.id = id;
  }

  getId(): string {
    return this.id;
  }

  getSheetByName(name: string): MockSheet | null {
    return this.sheets.get(name) || null;
  }

  getSheets(): MockSheet[] {
    return Array.from(this.sheets.values());
  }

  insertSheet(name: string): MockSheet {
    const sh = new MockSheet(this, name);
    this.sheets.set(name, sh);
    return sh;
  }

  deleteSheet(sheet: MockSheet): void {
    this.sheets.delete(sheet.getName());
  }

  renameSheet(oldName: string, newName: string): void {
    const sh = this.sheets.get(oldName);
    if (!sh) return;
    this.sheets.delete(oldName);
    this.sheets.set(newName, sh);
  }

  cloneWithId(newId: string): MockSpreadsheet {
    const copy = new MockSpreadsheet(newId);
    for (const [name, sh] of this.sheets.entries()) {
      copy.sheets.set(name, sh.cloneInto(copy));
    }
    return copy;
  }

  resolveRangeMatrix(ref: string, currentSheet: MockSheet, visited: Set<string>): any[][] {
    const trimmed = ref.trim();
    let targetSheet = currentSheet;
    let addr = trimmed;
    const sheetMatch = /^(?:'([^']+)'|([A-Za-z0-9_]+))!(.+)$/.exec(trimmed);
    if (sheetMatch) {
      const shName = sheetMatch[1] || sheetMatch[2];
      const found = this.getSheetByName(shName);
      if (!found) throw new Error('#REF!');
      targetSheet = found;
      addr = sheetMatch[3];
    }
    const { r1, c1, r2, c2 } = parseA1(addr);
    const boundedR2 = Math.min(r2, Math.max(r1, targetSheet.getLastRow()));
    const out: any[][] = [];
    for (let r = r1; r <= boundedR2; r++) {
      const row: any[] = [];
      for (let c = c1; c <= c2; c++) {
        row.push(targetSheet.getCellValue(r, c, visited));
      }
      out.push(row);
    }
    return out;
  }

  evaluateFormula(sheet: MockSheet, expr: string, curRow: number, curCol: number, visited: Set<string>): any {
    try {
      return this.evalExpr(sheet, expr.trim(), curRow, curCol, visited);
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (/^#(ERROR!|REF!|VALUE!|NAME\?|N\/A|DIV\/0!)$/.test(msg)) return msg;
      return '#ERROR!';
    }
  }

  private isRangeRef(token: string): boolean {
    return /^(?:(?:'[^']+'|[A-Za-z0-9_]+)!)?\$?[A-Z]+(?:\$?\d+)?:\$?[A-Z]+(?:\$?\d+)?$/i.test(token.trim());
  }

  private isCellRef(token: string): boolean {
    return /^(?:(?:'[^']+'|[A-Za-z0-9_]+)!)?\$?[A-Z]+\$?\d+$/i.test(token.trim());
  }

  private flattenValues(val: any): any[] {
    if (!Array.isArray(val)) return [val];
    const out: any[] = [];
    for (const item of val) {
      if (Array.isArray(item)) out.push(...item);
      else out.push(item);
    }
    return out;
  }

  private evalBroadcastOp(a: any, b: any, fn: (x: any, y: any) => any): any {
    const aArr = Array.isArray(a);
    const bArr = Array.isArray(b);
    if (!aArr && !bArr) return fn(a, b);
    const flatA = this.flattenValues(a);
    const flatB = this.flattenValues(b);
    const len = Math.max(flatA.length, flatB.length);
    const out: any[] = [];
    for (let i = 0; i < len; i++) {
      const xv = aArr ? flatA[i] : a;
      const yv = bArr ? flatB[i] : b;
      out.push(fn(xv, yv));
    }
    return out;
  }

  private evalExpr(sheet: MockSheet, raw: string, curRow: number, curCol: number, visited: Set<string>): any {
    const expr = raw.trim();
    if (!expr) return '';

    // Strip wrapping parens if matching full expression
    if (expr.startsWith('(') && findMatchingParen(expr, 0) === expr.length - 1) {
      return this.evalExpr(sheet, expr.slice(1, -1), curRow, curCol, visited);
    }

    // String literal
    if (expr.startsWith('"') && expr.endsWith('"') && expr.length >= 2) {
      let valid = true;
      for (let i = 1; i < expr.length - 1; i++) {
        if (expr[i] === '"') {
          if (expr[i + 1] === '"') i++;
          else {
            valid = false;
            break;
          }
        }
      }
      if (valid) return expr.slice(1, -1).replace(/""/g, '"');
    }

    // Number literal
    if (/^-?\d+(?:\.\d+)?$/.test(expr)) {
      return Number(expr);
    }

    if (expr.toUpperCase() === 'TRUE') return true;
    if (expr.toUpperCase() === 'FALSE') return false;

    // Scan top-level binary operators by ascending precedence
    const opGroups: string[][] = [
      ['<>', '<=', '>=', '=', '<', '>'],
      ['&'],
      ['+', '-'],
      ['*', '/']
    ];
    for (const ops of opGroups) {
      let depth = 0;
      let inStr = false;
      let inSheetQuote = false;
      for (let i = expr.length - 1; i >= 0; i--) {
        const ch = expr[i];
        if (inStr) {
          if (ch === '"') {
            if (expr[i - 1] === '"') i--;
            else inStr = false;
          }
          continue;
        }
        if (inSheetQuote) {
          if (ch === "'") inSheetQuote = false;
          continue;
        }
        if (ch === '"') {
          inStr = true;
          continue;
        }
        if (ch === "'") {
          inSheetQuote = true;
          continue;
        }
        if (ch === ')') {
          depth++;
          continue;
        }
        if (ch === '(') {
          depth--;
          continue;
        }
        if (depth !== 0) continue;

        for (const op of ops) {
          const start = i - op.length + 1;
          if (start <= 0) continue;
          if (expr.slice(start, i + 1) === op) {
            // Avoid matching <, >, = inside <=, >=, <>
            if (op.length === 1 && (op === '=' || op === '<' || op === '>')) {
              const prev = expr[start - 1];
              if (prev === '<' || prev === '>' || prev === '=') continue;
            }
            // Avoid unary +/- at start or after operator
            if ((op === '+' || op === '-') && /[\s+\-*/&(=<>]$/.test(expr.slice(0, start).trimEnd())) {
              continue;
            }
            const left = this.evalExpr(sheet, expr.slice(0, start), curRow, curCol, visited);
            const right = this.evalExpr(sheet, expr.slice(i + 1), curRow, curCol, visited);
            if (op === '&') {
              return this.evalBroadcastOp(left, right, (x, y) => `${x ?? ''}${y ?? ''}`);
            }
            if (op === '+') return this.evalBroadcastOp(left, right, (x, y) => toNumber(x) + toNumber(y));
            if (op === '-') return this.evalBroadcastOp(left, right, (x, y) => toNumber(x) - toNumber(y));
            if (op === '*') return this.evalBroadcastOp(left, right, (x, y) => toNumber(x) * toNumber(y));
            if (op === '/') {
              return this.evalBroadcastOp(left, right, (x, y) => {
                const denom = toNumber(y);
                if (denom === 0) throw new Error('#DIV/0!');
                return toNumber(x) / denom;
              });
            }
            return this.evalBroadcastOp(left, right, (x, y) => {
              const cmpEq = (a: any, b: any) => {
                if (a === b) return true;
                if (typeof a === 'number' && typeof b === 'number') return a === b;
                if ((a === '' || a === null || a === undefined) && (b === '' || b === null || b === undefined)) return true;
                return String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();
              };
              if (op === '=') return cmpEq(x, y);
              if (op === '<>') return !cmpEq(x, y);
              const xn = typeof x === 'number' ? x : Number(x);
              const yn = typeof y === 'number' ? y : Number(y);
              if (Number.isFinite(xn) && Number.isFinite(yn)) {
                if (op === '<') return xn < yn;
                if (op === '>') return xn > yn;
                if (op === '<=') return xn <= yn;
                if (op === '>=') return xn >= yn;
              }
              const xs = String(x ?? '');
              const ys = String(y ?? '');
              if (op === '<') return xs < ys;
              if (op === '>') return xs > ys;
              if (op === '<=') return xs <= ys;
              if (op === '>=') return xs >= ys;
              return false;
            });
          }
        }
      }
    }

    // Function call
    const fnMatch = /^([A-Z_][A-Z0-9_]*)\s*\(/i.exec(expr);
    if (fnMatch) {
      const fnName = fnMatch[1].toUpperCase();
      const openIdx = fnMatch[0].length - 1;
      const closeIdx = findMatchingParen(expr, openIdx);
      if (closeIdx === expr.length - 1) {
        const argStr = expr.slice(openIdx + 1, closeIdx);
        const rawArgs = argStr.trim() === '' ? [] : splitTopLevelArgs(argStr, ';');
        return this.evalFunction(sheet, fnName, rawArgs, curRow, curCol, visited);
      }
    }

    // Range reference
    if (this.isRangeRef(expr)) {
      return this.resolveRangeMatrix(expr, sheet, visited);
    }

    // Single cell reference
    if (this.isCellRef(expr)) {
      const mat = this.resolveRangeMatrix(expr, sheet, visited);
      return mat[0]?.[0] ?? '';
    }

    throw new Error('#NAME?');
  }

  private evalFunction(
    sheet: MockSheet,
    fnName: string,
    rawArgs: string[],
    curRow: number,
    curCol: number,
    visited: Set<string>
  ): any {
    const evalArg = (idx: number) => this.evalExpr(sheet, rawArgs[idx] ?? '', curRow, curCol, visited);

    switch (fnName) {
      case 'ROW':
        return rawArgs.length === 0 ? curRow : 1;
      case 'TODAY':
        return new Date();
      case 'IF': {
        const cond = evalArg(0);
        return cond ? evalArg(1) : rawArgs.length >= 3 ? evalArg(2) : false;
      }
      case 'IFERROR': {
        try {
          const val = evalArg(0);
          if (isErrorString(val)) return rawArgs.length >= 2 ? evalArg(1) : '';
          if (Array.isArray(val)) {
            return val.map(item => (isErrorString(item) ? (rawArgs.length >= 2 ? evalArg(1) : '') : item));
          }
          return val;
        } catch {
          return rawArgs.length >= 2 ? evalArg(1) : '';
        }
      }
      case 'MAX': {
        let best = -Infinity;
        let found = false;
        for (let i = 0; i < rawArgs.length; i++) {
          const vals = this.flattenValues(evalArg(i));
          for (const v of vals) {
            if (v === '' || v === null || v === undefined) continue;
            const n = Number(v);
            if (Number.isFinite(n)) {
              if (!found || n > best) best = n;
              found = true;
            }
          }
        }
        return found ? best : 0;
      }
      case 'SUM': {
        let total = 0;
        for (let i = 0; i < rawArgs.length; i++) {
          const vals = this.flattenValues(evalArg(i));
          for (const v of vals) {
            if (v === '' || v === null || v === undefined) continue;
            const n = Number(v);
            if (Number.isFinite(n)) total += n;
          }
        }
        return total;
      }
      case 'SUMPRODUCT': {
        const arrays = rawArgs.map((_, i) => this.flattenValues(evalArg(i)));
        const maxLen = arrays.reduce((m, a) => Math.max(m, a.length), 0);
        let sum = 0;
        for (let idx = 0; idx < maxLen; idx++) {
          let prod = 1;
          for (const arr of arrays) {
            const v = arr[idx];
            if (typeof v === 'boolean') prod *= v ? 1 : 0;
            else if (v === '' || v === null || v === undefined) prod *= 0;
            else {
              const n = Number(v);
              prod *= Number.isFinite(n) ? n : 0;
            }
          }
          sum += prod;
        }
        return sum;
      }
      case 'COUNTA': {
        let count = 0;
        for (let i = 0; i < rawArgs.length; i++) {
          const vals = this.flattenValues(evalArg(i));
          for (const v of vals) {
            if (v !== '' && v !== null && v !== undefined) count++;
          }
        }
        return count;
      }
      case 'VLOOKUP': {
        const lookupVal = evalArg(0);
        const table = evalArg(1);
        const colIdx = Math.floor(toNumber(evalArg(2)));
        if (!Array.isArray(table)) throw new Error('#VALUE!');
        const needle = String(lookupVal ?? '').trim().toUpperCase();
        for (const row of table) {
          if (!Array.isArray(row)) continue;
          if (String(row[0] ?? '').trim().toUpperCase() === needle) {
            if (colIdx < 1 || colIdx > row.length) throw new Error('#REF!');
            return row[colIdx - 1];
          }
        }
        throw new Error('#N/A');
      }
      case 'INDEX': {
        const arr = evalArg(0);
        const rIdx = Math.floor(toNumber(evalArg(1)));
        const cIdx = rawArgs.length >= 3 ? Math.floor(toNumber(evalArg(2))) : 1;
        if (!Array.isArray(arr)) return arr;
        const row = arr[rIdx - 1];
        if (!row) return '';
        return Array.isArray(row) ? (row[cIdx - 1] ?? '') : row;
      }
      case 'CONCATENATE':
        return rawArgs.map((_, i) => String(evalArg(i) ?? '')).join('');
      case 'ISNUMBER': {
        const val = evalArg(0);
        return typeof val === 'number' && Number.isFinite(val);
      }
      case 'TRIM':
        return String(evalArg(0) ?? '').trim();
      case 'LOWER':
        return String(evalArg(0) ?? '').toLowerCase();
      case 'TO_TEXT': {
        const val = evalArg(0);
        return Array.isArray(val) ? this.flattenValues(val).map(x => String(x ?? '')) : String(val ?? '');
      }
      case 'VALUE': {
        const val = evalArg(0);
        const conv = (x: any) => {
          if (typeof x === 'number') return x;
          const n = Number(String(x ?? '').trim());
          if (!Number.isFinite(n)) throw new Error('#VALUE!');
          return n;
        };
        return Array.isArray(val) ? this.flattenValues(val).map(conv) : conv(val);
      }
      case 'LEFT': {
        const val = evalArg(0);
        const n = rawArgs.length >= 2 ? Math.floor(toNumber(evalArg(1))) : 1;
        return Array.isArray(val)
          ? this.flattenValues(val).map(x => String(x ?? '').slice(0, n))
          : String(val ?? '').slice(0, n);
      }
      case 'RIGHT': {
        const val = evalArg(0);
        const n = rawArgs.length >= 2 ? Math.floor(toNumber(evalArg(1))) : 1;
        return String(val ?? '').slice(-n);
      }
      case 'MID': {
        const str = String(evalArg(0) ?? '');
        const start = Math.max(1, Math.floor(toNumber(evalArg(1))));
        const count = Math.max(0, Math.floor(toNumber(evalArg(2))));
        return str.slice(start - 1, start - 1 + count);
      }
      case 'FIND': {
        const needle = String(evalArg(0) ?? '');
        const hay = String(evalArg(1) ?? '');
        const pos = hay.indexOf(needle);
        if (pos === -1) throw new Error('#VALUE!');
        return pos + 1;
      }
      case 'YEAR': {
        const val = evalArg(0);
        const d = val instanceof Date ? val : new Date(String(val));
        if (Number.isNaN(d.getTime())) throw new Error('#VALUE!');
        return d.getUTCFullYear();
      }
      case 'MONTH': {
        const val = evalArg(0);
        const d = val instanceof Date ? val : new Date(String(val));
        if (Number.isNaN(d.getTime())) throw new Error('#VALUE!');
        return d.getUTCMonth() + 1;
      }
      case 'TEXT': {
        const val = evalArg(0);
        const fmt = String(evalArg(1) ?? '').toLowerCase();
        const fmtOne = (x: any): string => {
          if (fmt === '00') {
            const n = Math.floor(Number(x));
            return Number.isFinite(n) ? String(n).padStart(2, '0') : '';
          }
          if (fmt === 'yyyy-mm') {
            if (x instanceof Date) return formatDateTz(x, 'Asia/Jakarta', 'yyyy-MM');
            const s = String(x ?? '').trim();
            const m = /^(\d{4})-(\d{2})/.exec(s);
            if (m) return `${m[1]}-${m[2]}`;
            const d = new Date(s);
            if (!Number.isNaN(d.getTime())) return formatDateTz(d, 'Asia/Jakarta', 'yyyy-MM');
            throw new Error('#VALUE!');
          }
          return String(x ?? '');
        };
        return Array.isArray(val) ? this.flattenValues(val).map(fmtOne) : fmtOne(val);
      }
      case 'SWITCH': {
        const target = String(evalArg(0) ?? '').toLowerCase();
        for (let i = 1; i + 1 < rawArgs.length; i += 2) {
          if (String(evalArg(i) ?? '').toLowerCase() === target) {
            return evalArg(i + 1);
          }
        }
        if (rawArgs.length % 2 === 0) return evalArg(rawArgs.length - 1);
        return MONTH_NAME_MAP[target] ?? '#N/A';
      }
      default:
        throw new Error('#NAME?');
    }
  }
}

export interface GasMockEnv {
  ctx: Record<string, any>;
  ss: MockSpreadsheet;
  spreadsheets: Map<string, MockSpreadsheet>;
  driveFiles: Map<string, MockDriveFile>;
  driveFolders: Map<string, MockDriveFolder>;
  triggers: MockTrigger[];
  cache: Map<string, { value: string; expiresAt: number }>;
  properties: Map<string, string>;
  invokePost(action: string, payload?: Record<string, any>, token?: string): any;
  loginAs(username: string, password: string): { token: string; user: any; raw: any };
  findFormulaErrors(): Array<{ sheet: string; cell: string; formula: string; value: any }>;
}

export function createGasMockRuntime(options?: { rootDir?: string }): GasMockEnv {
  const rootDir = options?.rootDir ?? process.cwd();
  const ss = new MockSpreadsheet('SS_MAIN_001');
  const spreadsheets = new Map<string, MockSpreadsheet>([[ss.id, ss]]);
  const driveFiles = new Map<string, MockDriveFile>();
  const driveFolders = new Map<string, MockDriveFolder>();
  const triggers: MockTrigger[] = [];
  const cache = new Map<string, { value: string; expiresAt: number }>();
  const properties = new Map<string, string>();
  let idSeq = 1;
  let uuidSeq = 1;

  const makeBlob = (data: any, contentType = 'application/octet-stream', name = 'file'): MockBlob => {
    let bytes: number[];
    if (Array.isArray(data)) {
      bytes = data.map(b => (b > 127 ? b - 256 : b));
    } else if (typeof data === 'string') {
      bytes = Array.from(Buffer.from(data, 'utf8')).map(b => (b > 127 ? b - 256 : b));
    } else {
      bytes = [];
    }
    let blobName = name;
    return {
      getBytes: () => bytes.slice(),
      getContentType: () => contentType,
      getName: () => blobName,
      getDataAsString: () => Buffer.from(bytes.map(b => b & 255)).toString('utf8'),
      setName: (nextName: string) => {
        blobName = nextName;
        return makeBlob(bytes, contentType, nextName);
      }
    };
  };

  const registerFile = (
    name: string,
    opts: { mimeType?: string; bytes?: number[]; spreadsheetId?: string; parentFolderId?: string } = {}
  ): MockDriveFile => {
    const fileId = `FILE_${String(idSeq++).padStart(5, '0')}`;
    const file: MockDriveFile = {
      id: fileId,
      name,
      trashed: false,
      access: 'PRIVATE',
      permission: 'NONE',
      mimeType: opts.mimeType || 'application/octet-stream',
      bytes: (opts.bytes || []).slice(),
      spreadsheetId: opts.spreadsheetId,
      parentFolderId: opts.parentFolderId,
      createdAt: new Date(),
      getId: () => file.id,
      getName: () => file.name,
      setName: (nextName: string) => {
        file.name = nextName;
        return file;
      },
      getMimeType: () => file.mimeType,
      getSize: () => file.bytes.length,
      getBlob: () => makeBlob(file.bytes, file.mimeType, file.name),
      getDateCreated: () => file.createdAt,
      getLastUpdated: () => file.createdAt,
      setSharing: (access: string, permission: string) => {
        file.access = access;
        file.permission = permission;
        return file;
      },
      getSharingAccess: () => file.access,
      getSharingPermission: () => file.permission,
      setTrashed: (flag: boolean) => {
        file.trashed = Boolean(flag);
        return file;
      },
      isTrashed: () => file.trashed,
      makeCopy: (newName: string, destination?: MockDriveFolder) => {
        const copied = registerFile(newName, {
          mimeType: file.mimeType,
          bytes: file.bytes,
          parentFolderId: destination ? destination.id : file.parentFolderId
        });
        if (file.spreadsheetId && spreadsheets.has(file.spreadsheetId)) {
          const orig = spreadsheets.get(file.spreadsheetId)!;
          copied.spreadsheetId = copied.id;
          spreadsheets.set(copied.id, orig.cloneWithId(copied.id));
        }
        return copied;
      },
      moveTo: (destination: MockDriveFolder) => {
        file.parentFolderId = destination.id;
        return file;
      },
      getParents: () => {
        const parent = file.parentFolderId ? driveFolders.get(file.parentFolderId) : undefined;
        return makeIterator(parent ? [parent] : []);
      },
      getUrl: () => `https://drive.google.com/file/d/${file.id}/view`
    };
    driveFiles.set(fileId, file);
    return file;
  };

  // Register main spreadsheet as a Drive file so DriveApp.getFileById(ss.getId()).makeCopy(...) works
  const mainFile = registerFile('AMS_MAIN_SPREADSHEET', {
    mimeType: 'application/vnd.google-apps.spreadsheet',
    spreadsheetId: ss.id
  });
  mainFile.id = ss.id;
  driveFiles.delete('FILE_00001');
  driveFiles.set(ss.id, mainFile);

  const registerFolder = (name: string, parentId?: string): MockDriveFolder => {
    const folderId = `FOLDER_${String(idSeq++).padStart(5, '0')}`;
    const folder: MockDriveFolder = {
      id: folderId,
      name,
      parentId,
      trashed: false,
      getId: () => folder.id,
      getName: () => folder.name,
      isTrashed: () => Boolean(folder.trashed),
      setTrashed: (flag: boolean) => {
        folder.trashed = Boolean(flag);
        return folder;
      },
      getFolders: () =>
        makeIterator(Array.from(driveFolders.values()).filter(f => f.parentId === folder.id && !f.trashed)),
      getFoldersByName: (subName: string) =>
        makeIterator(Array.from(driveFolders.values()).filter(f => f.parentId === folder.id && f.name === subName && !f.trashed)),
      createFolder: (subName: string) => registerFolder(subName, folder.id),
      createFile: (blob: MockBlob) =>
        registerFile(blob.getName(), {
          mimeType: blob.getContentType(),
          bytes: blob.getBytes(),
          parentFolderId: folder.id
        }),
      getFiles: () =>
        makeIterator(Array.from(driveFiles.values()).filter(f => f.parentFolderId === folder.id && !f.trashed)),
      getFilesByName: (fName: string) =>
        makeIterator(Array.from(driveFiles.values()).filter(f => f.parentFolderId === folder.id && f.name === fName && !f.trashed)),
      searchFiles: (_query: string) =>
        makeIterator(Array.from(driveFiles.values()).filter(f => f.parentFolderId === folder.id && !f.trashed))
    };
    driveFolders.set(folderId, folder);
    return folder;
  };

  const toSignedBytes = (val: string | number[]): number[] => {
    if (Array.isArray(val)) return val.map(b => b & 255);
    return Array.from(Buffer.from(String(val), 'utf8'));
  };

  const toGasSigned = (buf: Buffer): number[] =>
    Array.from(buf).map(b => (b > 127 ? b - 256 : b));

  const ctx: Record<string, any> = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    Logger: {
      log: () => {}
    },
    SpreadsheetApp: {
      ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' },
      getActiveSpreadsheet: () => ss,
      openById: (id: string) => {
        const found = spreadsheets.get(id);
        if (!found) throw new Error(`Spreadsheet not found: ${id}`);
        return found;
      },
      flush: () => {},
      getUi: () => {
        throw new Error('No UI context in headless test runtime');
      }
    },
    CacheService: {
      getScriptCache: () => ({
        get: (key: string) => {
          const entry = cache.get(key);
          if (!entry) return null;
          if (Date.now() > entry.expiresAt) {
            cache.delete(key);
            return null;
          }
          return entry.value;
        },
        put: (key: string, value: string, ttlSeconds = 600) => {
          cache.set(key, {
            value: String(value),
            expiresAt: Date.now() + ttlSeconds * 1000
          });
        },
        remove: (key: string) => {
          cache.delete(key);
        },
        removeAll: (keys: string[]) => {
          for (const k of keys) cache.delete(k);
        }
      })
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => (properties.has(k) ? properties.get(k)! : null),
        setProperty: (k: string, v: string) => {
          properties.set(k, String(v));
        },
        deleteProperty: (k: string) => {
          properties.delete(k);
        },
        getKeys: () => Array.from(properties.keys()),
        getProperties: () => Object.fromEntries(properties.entries())
      })
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        waitLock: () => {},
        releaseLock: () => {}
      })
    },
    DriveApp: {
      Access: { PRIVATE: 'PRIVATE', ANYONE_WITH_LINK: 'ANYONE_WITH_LINK', ANYONE: 'ANYONE' },
      Permission: { NONE: 'NONE', VIEW: 'VIEW', EDIT: 'EDIT' },
      getFileById: (id: string) => {
        const f = driveFiles.get(id);
        if (!f) throw new Error(`Drive file not found: ${id}`);
        return f;
      },
      getFolderById: (id: string) => {
        const folder = driveFolders.get(id);
        if (!folder) throw new Error(`Drive folder not found: ${id}`);
        return folder;
      },
      getFoldersByName: (name: string) =>
        makeIterator(Array.from(driveFolders.values()).filter(f => !f.parentId && f.name === name && !f.trashed)),
      createFolder: (name: string) => registerFolder(name),
      getFilesByName: (name: string) =>
        makeIterator(Array.from(driveFiles.values()).filter(f => f.name === name && !f.trashed)),
      getFiles: () => makeIterator(Array.from(driveFiles.values()).filter(f => !f.trashed)),
      searchFiles: (_query: string) => makeIterator(Array.from(driveFiles.values()).filter(f => !f.trashed))
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      newTrigger: (handler: string) => {
        const trig: MockTrigger = { handler, getHandlerFunction: () => trig.handler };
        const builder = {
          timeBased: () => builder,
          everyDays: (days: number) => {
            trig.everyDaysValue = days;
            return builder;
          },
          atHour: (hour: number) => {
            trig.atHourValue = hour;
            return builder;
          },
          create: () => {
            triggers.push(trig);
            return trig;
          }
        };
        return builder;
      }
    },
    ContentService: {
      MimeType: { JSON: 'application/json', TEXT: 'text/plain' },
      createTextOutput: (text: string) => {
        let mime = 'text/plain';
        const out = {
          setMimeType: (m: string) => {
            mime = m;
            return out;
          },
          getContent: () => text,
          getMimeType: () => mime
        };
        return out;
      }
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      getUuid: () => {
        const raw = crypto.randomUUID ? crypto.randomUUID() : `00000000-0000-4000-8000-${String(uuidSeq++).padStart(12, '0')}`;
        return raw;
      },
      formatDate: (d: Date | string | number, tz: string, fmt: string) => formatDateTz(d, tz, fmt),
      newBlob: (data: any, contentType?: string, name?: string) => makeBlob(data, contentType, name),
      computeDigest: (_alg: string, val: any) => {
        const buf = Buffer.from(toSignedBytes(val));
        return toGasSigned(crypto.createHash('sha256').update(buf).digest());
      },
      computeHmacSha256Signature: (val: any, key: any) => {
        const msgBuf = Buffer.from(toSignedBytes(val));
        const keyBuf = Buffer.from(toSignedBytes(key));
        return toGasSigned(crypto.createHmac('sha256', keyBuf).update(msgBuf).digest());
      },
      base64Encode: (data: any) => {
        const buf = Buffer.from(toSignedBytes(data));
        return buf.toString('base64');
      },
      base64Decode: (str: string) => toGasSigned(Buffer.from(String(str), 'base64'))
    },
    Session: {
      getScriptTimeZone: () => 'Asia/Jakarta'
    }
  };

  vm.createContext(ctx);
  for (const file of GAS_FILES) {
    const fullPath = path.join(rootDir, file);
    const code = fs.readFileSync(fullPath, 'utf8');
    vm.runInContext(code, ctx, { filename: file });
  }

  const invokePost = (action: string, payload: Record<string, any> = {}, token?: string) => {
    const body = JSON.stringify({
      action,
      ...payload,
      ...(token !== undefined ? { token } : {})
    });
    const out = ctx.doPost({ postData: { contents: body } });
    return JSON.parse(out.getContent());
  };

  const loginAs = (username: string, password: string) => {
    const raw = invokePost('login', { username, password });
    return { token: raw.token, user: raw.user, raw };
  };

  const findFormulaErrors = () => {
    const errs: Array<{ sheet: string; cell: string; formula: string; value: any }> = [];
    for (const sh of ss.getSheets()) {
      for (let r = 0; r < sh.formulas.length; r++) {
        const fRow = sh.formulas[r] || [];
        for (let c = 0; c < fRow.length; c++) {
          const formula = fRow[c];
          if (formula && formula.startsWith('=')) {
            const val = sh.getCellValue(r + 1, c + 1);
            if (isErrorString(val)) {
              errs.push({
                sheet: sh.getName(),
                cell: `R${r + 1}C${c + 1}`,
                formula,
                value: val
              });
            }
          }
        }
      }
    }
    return errs;
  };

  return {
    ctx,
    ss,
    spreadsheets,
    driveFiles,
    driveFolders,
    triggers,
    cache,
    properties,
    invokePost,
    loginAs,
    findFormulaErrors
  };
}
