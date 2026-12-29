import { createHash } from "node:crypto";
import { readFile, readdir, lstat } from "node:fs/promises";
import path from "node:path";
import { isCalendarDay, isRecord } from "@/shared/guards";

type Source = { id: string; kind: string };
type Entry = { file: string; sha256: string };
type Account = { source: string; directory: string; entries: Map<string, Entry> };
type Raw = Record<string, unknown>;
const number = (value: unknown): value is string => typeof value === "string" && /^-?\d{1,24}(\.\d{1,16})?$/.test(value);
export function publicCode(value: unknown): value is string {
  return typeof value === "string" && /^[\p{L}\p{N}._+/-]{1,30}$/u.test(value) && !/^0x[\da-f]{8,}/i.test(value);
}

async function fileJSON(file: string, digest?: string): Promise<unknown> {
  const stat = await lstat(file);
  if (!stat.isFile() || stat.size > 8_000_000) throw Error("结单文件无效");
  const bytes = await readFile(file);
  if (digest && createHash("sha256").update(bytes).digest("hex") !== digest) throw Error("结单校验失败");
  return JSON.parse(bytes.toString("utf8"));
}

// 只读取已通过账户核验且仍关联本机来源的归档，不把路径、账户、成交编号、原始备注交给模型。
export function statementArchive(dataDir: string) {
  const base = path.join(dataDir, "statement-archives", "longbridge");
  return async (sources: Source[]) => {
    const accounts: Account[] = [];
    const folders = await readdir(base, { withFileTypes: true }).catch(() => []);
    for (const folder of folders) {
      if (!folder.isDirectory() || !/^[\w-]{1,96}$/.test(folder.name)) continue;
      const directory = path.join(base, folder.name);
      try {
        const verification = await fileJSON(path.join(directory, "identity-verification.json"));
        if (
          !isRecord(verification) ||
          verification.sdkMatchesCli !== true ||
          verification.sourceCredentialMatches !== true ||
          verification.statementMatchesIdentity !== true
        )
          continue;
        const source = sources.find((item) => item.id === verification.sourceId && item.kind === "longbridge");
        if (!source || !(await lstat(path.join(directory, "daily"))).isDirectory()) continue;
        const manifest = await fileJSON(path.join(directory, "archive-manifest.json"));
        if (!Array.isArray(manifest)) continue;
        const entries = new Map<string, Entry>();
        for (const item of manifest) {
          if (
            !isRecord(item) ||
            typeof item.file !== "string" ||
            typeof item.sha256 !== "string" ||
            !/^[a-f0-9]{64}$/.test(item.sha256)
          )
            continue;
          const day = item.file.replace(/^daily\/(\d{4})(\d\d)(\d\d)\.json$/, "$1-$2-$3");
          if (isCalendarDay(day) && day !== item.file) entries.set(day, { file: item.file, sha256: item.sha256 });
        }
        if (entries.size) accounts.push({ source: source.id, directory, entries });
      } catch {
        /* 单个归档损坏时保留其他来源的可核对结果。 */
      }
    }
    return accounts;
  };
}

export type StatementArchive = ReturnType<typeof statementArchive>;
export function statementDays(accounts: Account[]) {
  return [...new Set(accounts.flatMap((account) => Array.from(account.entries.keys())))].sort();
}

function code(row: Raw) {
  const market = row.market;
  return publicCode(row.code)
    ? row.code + (["US", "HK", "SG", "SH", "SZ"].includes(String(market)) ? "." + market : "")
    : null;
}

async function readDay(account: Account, day: string) {
  const info = account.entries.get(day);
  if (!info) return null;
  const data = await fileJSON(path.join(account.directory, info.file), info.sha256).catch(() => null);
  if (!isRecord(data) || !Array.isArray(data.equity_holdings)) return null;
  const holdings = data.equity_holdings.filter(isRecord).flatMap((row) => {
    const symbol = code(row);
    if (!symbol || !number(row.ledger_quantity) || !publicCode(row.currency)) return [];
    return [
      {
        symbol,
        quantity: row.ledger_quantity,
        currency: row.currency,
        price: number(row.close_price) ? row.close_price : null,
        value: number(row.market_value) ? row.market_value : null,
      },
    ];
  });
  return { holdings };
}

export async function statementPositions(accounts: Account[], day: string) {
  return Promise.all(
    accounts
      .filter((account) => account.entries.has(day))
      .map(async (account) => ({
        source: account.source,
        holdings: (await readDay(account, day))?.holdings,
      })),
  );
}
