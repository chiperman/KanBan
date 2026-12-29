import { createHash, randomUUID } from "node:crypto";
import { link, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";

import { matchesSourceIdentity } from "@/domain/asset-sources";
import { assertHistoryAccountBindings } from "@/domain/source-investment-history";
import type { Clock } from "@/server/ports";
import {
  atomicWritePrivateFile,
  ensurePrivateDirectory,
  readPrivateFile,
} from "@/server/local-data-permissions";
import {
  decodeBackupDocument,
  encodeBackupDocument,
  SENSITIVE_ASSET_DATA_WARNING,
  type BackupRestoreConfirmation,
  type BackupRestorePreview,
  type BackupSummary,
  type BusinessDataBackup,
  type BusinessDataBackupStore,
  type BusinessDataState,
} from "./document-codec";

export { SENSITIVE_ASSET_DATA_WARNING } from "./document-codec";
export type {
  BackupRestoreConfirmation,
  BackupRestorePreview,
  BackupSummary,
  BusinessDataBackup,
  BusinessDataBackupStore,
  BusinessDataState,
} from "./document-codec";

/** 新导出的文件也应能重新上传。已有的本地文件仍可直接预演与恢复。 */
export const MAX_BACKUP_CONTENTS_BYTES = 32 * 1024 * 1024;
/** 上传文件名落盘前必须可安全使用；与本机导出产物同规则。 */
const BACKUP_FILE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.json$/i;

export class CredentialFreeBusinessDataBackup implements BusinessDataBackup {
  constructor(
    private readonly store: BusinessDataBackupStore,
    private readonly backupDirectory: string,
    private readonly clock: Clock,
    private readonly onRestored?: () => void,
  ) {}

  private backupPath(fileName: string): string {
    if (
      path.basename(fileName) !== fileName ||
      !BACKUP_FILE_NAME.test(fileName)
    ) {
      throw new Error("备份文件名无效");
    }
    return path.join(this.backupDirectory, fileName);
  }

  /** 导出和上传均先试恢复，再以硬链接原子创建目标；同名时重试，不覆盖备份。 */
  private async saveBackup(fileName: string, contents: string) {
    this.backupPath(fileName);
    if (Buffer.byteLength(contents, "utf8") > MAX_BACKUP_CONTENTS_BYTES) {
      throw new Error(`备份文件超过 ${MAX_BACKUP_CONTENTS_BYTES / (1024 * 1024)} MB，无法保存为可上传的业务备份`);
    }
    const { checksum } = await this.validateContents(contents);
    const base = fileName;
    const stem = base.slice(0, -".json".length);
    const temporaryPath = path.join(this.backupDirectory, `.backup-${randomUUID()}.tmp`);
    try {
      await atomicWritePrivateFile(temporaryPath, contents);
      for (let attempt = 0; ; attempt += 1) {
        const candidate = attempt === 0 ? base : `${stem}-${attempt}.json`;
        try {
          await link(temporaryPath, this.backupPath(candidate));
          return { fileName: candidate, checksum };
        } catch (error) {
          if (typeof error !== "object" || error === null || !("code" in error) || error.code !== "EEXIST") {
            throw error;
          }
        }
      }
    } finally {
      await rm(temporaryPath, { force: true });
    }
  }

  private async validateContents(contents: string) {
    const decoded = decodeBackupDocument(contents);
    await this.store.validateBusinessData(decoded.state);
    return decoded;
  }

  private async decode(fileName: string) {
    return this.validateContents(await readPrivateFile(this.backupPath(fileName)));
  }

  private previewFor(
    { state, omitted, checksum }: ReturnType<typeof decodeBackupDocument>,
    current: BusinessDataState,
  ): BackupRestorePreview {
    // 空库可以直接恢复。已有的身份在预演和替换事务内各核对一次，允许名称和授权状态变化。
    const existing = new Map(current.assetSources.map(source => [source.id, source]));
    for (const source of state.assetSources) {
      const previous = existing.get(source.id);
      if (previous && !matchesSourceIdentity(previous, source)) {
        throw new Error("备份与本机同一来源的类型或账户不一致，请核对备份中的账户");
      }
    }
    assertHistoryAccountBindings([
      ...(current.sourceInvestmentHistories ?? []), ...(current.investmentBooks?.imports ?? []),
      ...(state.sourceInvestmentHistories ?? []), ...(state.investmentBooks?.imports ?? []),
    ]);
    const { investmentBooks } = current;
    const bookFacts = investmentBooks
      ? investmentBooks.records.length + investmentBooks.members.length + (investmentBooks.scopeChanges?.length ?? 0)
      : 0;
    const dropsBooks = !state.investmentBooks && bookFacts > 0;
    const omittedHistory: NonNullable<BackupRestorePreview["omittedHistory"]> = {
      manualAssetRecords: 0, formalDailySettlements: 0,
    };
    const discarded: Partial<BusinessDataState> = {};
    for (const field of omitted) {
      const records = current[field];
      if (!records?.length) continue;
      omittedHistory[field] = records.length;
      Object.assign(discarded, { [field]: records });
    }
    if (dropsBooks) {
      omittedHistory.investmentBookRecords = bookFacts;
      discarded.investmentBooks = investmentBooks;
    }
    const dropsHistory = Object.keys(discarded).length > 0;
    const days = state.dailyAssetSnapshots.map(({ day }) => day).sort();
    return {
      checksum,
      ...(dropsHistory ? {
        omittedHistory,
        discardConfirmation: createHash("sha256").update(JSON.stringify({ checksum, discarded })).digest("hex"),
      } : {}),
      sourceCount: state.assetSources.length,
      cardCount: state.assetCards.length,
      snapshotRange: {
        from: days[0] ?? null,
        to: days.at(-1) ?? null,
      },
      replaces: {
        sourceCount: current.assetSources.length,
        cardCount: current.assetCards.length,
        snapshotCount: current.dailyAssetSnapshots.length,
      },
      warning: dropsHistory
        ? `${SENSITIVE_ASSET_DATA_WARNING}此备份缺少部分现有历史，恢复前请核对将被替换的记录。`
        : SENSITIVE_ASSET_DATA_WARNING,
    };
  }

  async exportBackup(fileName?: string) {
    const createdAt = this.clock.now().toISOString();
    const requestedFileName = fileName ?? `asset-dashboard-${createdAt.replace(/[:.]/g, "-")}.json`;
    const { contents } = encodeBackupDocument(await this.store.readBusinessData(), createdAt);
    const saved = await this.saveBackup(requestedFileName, contents);
    return { ...saved, warning: SENSITIVE_ASSET_DATA_WARNING };
  }

  async previewRestore(fileName: string): Promise<BackupRestorePreview> {
    const decoded = await this.decode(fileName);
    return this.previewFor(decoded, await this.store.readBusinessData());
  }

  /** 只列出业务数据 JSON：备份目录里还可能有手工放入的 SQLite 修复快照。 */
  async listBackups(): Promise<BackupSummary[]> {
    await ensurePrivateDirectory(this.backupDirectory);
    const entries = await readdir(this.backupDirectory);
    const summaries = await Promise.all(
      entries
        .filter((name) => BACKUP_FILE_NAME.test(name) && path.basename(name) === name)
        .map(async (fileName) => {
          const info = await stat(this.backupPath(fileName)).catch(() => null);
          if (info === null || !info.isFile()) return null;
          return {
            fileName,
            modifiedAt: info.mtime.toISOString(),
            size: info.size,
          };
        }),
    );
    return summaries
      .filter((entry) => entry !== null)
      .sort((left, right) => right.fileName.localeCompare(left.fileName));
  }

  /** 上传的备份先解码校验，再以 0600 落盘，之后可反复选择恢复。 */
  async importBackup(input: {
    contents: string;
    fileName: string;
  }): Promise<{ fileName: string; warning: string }> {
    const { fileName } = await this.saveBackup(input.fileName, input.contents);
    return { fileName, warning: SENSITIVE_ASSET_DATA_WARNING };
  }

  async restore(fileName: string, confirmation: BackupRestoreConfirmation): Promise<BackupRestorePreview> {
    const decoded = await this.decode(fileName);
    if (decoded.checksum !== confirmation.checksum) {
      throw new Error("备份内容已变化，请重新预演并明确确认恢复");
    }
    const result = await this.store.replaceBusinessData(decoded.state, current => {
      const preview = this.previewFor(decoded, current);
      if (confirmation.discardConfirmation !== preview.discardConfirmation) {
        throw new Error("备份内容或将丢弃的历史与确认信息不符，请重新预演并明确确认丢弃范围");
      }
      return preview;
    });
    this.onRestored?.();
    return result;
  }
}
