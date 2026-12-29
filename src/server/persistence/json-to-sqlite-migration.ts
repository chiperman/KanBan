import { chmodSync, copyFileSync, existsSync, readFileSync } from "node:fs";

import { parseLegacyDashboardStateSync } from "./migrations";
import { SqliteDashboardDatabase } from "./sqlite-database";
import type { BusinessDataState } from "@/server/backup/business-data-backup";

export interface JsonToSqliteMigrationInput {
  databasePath: string;
  dashboardPath: string;
  cardsPath: string;
}

function ensureBackup(sourcePath: string): void {
  if (!existsSync(sourcePath)) return;
  const backupPath = `${sourcePath}.migration-backup`;
  const source = readFileSync(sourcePath);
  if (existsSync(backupPath)) {
    if (!source.equals(readFileSync(backupPath))) {
      throw new Error(`迁移备份与旧文件不一致: ${backupPath}`);
    }
    return;
  }
  copyFileSync(sourcePath, backupPath);
  chmodSync(backupPath, 0o600);
}

/** 一次性导入旧 Dashboard JSON；不会删除旧文件，也不会覆盖非空 SQLite。 */
export async function migrateJsonToSqlite(
  input: JsonToSqliteMigrationInput,
): Promise<{ sourceCount: number; cardCount: number; snapshotCount: number }> {
  const state = parseLegacyDashboardStateSync(input.dashboardPath, input.cardsPath);
  const database = new SqliteDashboardDatabase(input.databasePath);
  try {
    database.assertEmptyForMigration();
    ensureBackup(input.dashboardPath);
    ensureBackup(input.cardsPath);
    const businessState: BusinessDataState = {
      ...state,
      investmentCashflows: [],
      formalDailySettlements: [],
    };
    await database.validateBusinessData(businessState);
    database.migrateIntoEmptyDatabase(businessState);
    return {
      sourceCount: state.assetSources.length,
      cardCount: state.assetCards.length,
      snapshotCount: state.dailyAssetSnapshots.length,
    };
  } finally {
    database.close();
  }
}
