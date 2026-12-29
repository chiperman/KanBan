import { parseConnection } from "../../../plugins/sdk/longbridge-connection";
export * from "../../../plugins/sdk/longbridge-connection";

export class LongbridgeReconnectRequired extends Error {
  constructor() {
    super("请使用原账户重新连接长桥 CLI，原卡片和历史数据仍保留。");
  }
}

export function requireLongbridgeCli(reference: string | null, accountId: string) {
  const connection = parseConnection(reference);
  if (!connection || connection.accountId !== accountId) throw new LongbridgeReconnectRequired();
  return connection;
}
