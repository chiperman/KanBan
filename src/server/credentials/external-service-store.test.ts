import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import type { SecretStore } from "@/server/ports";
import { FileExternalServiceConfiguration } from "./external-service-store";

class FixtureSecrets implements SecretStore {
  readonly values = new Map<string, string>();
  readonly failing = new Set<string>();
  private nextReference = 0;

  async put(value: string): Promise<string> {
    const reference = `secret-${++this.nextReference}`;
    this.values.set(reference, value);
    return reference;
  }

  get(reference: string): Promise<string | null> {
    return Promise.resolve(this.values.get(reference) ?? null);
  }

  async replace(reference: string, value: string): Promise<void> {
    if (!this.values.has(reference)) throw new Error("凭证不存在");
    this.values.set(reference, value);
  }

  async remove(reference: string): Promise<void> {
    if (this.failing.has(reference)) throw new Error("fixture secret cleanup failure");
    this.values.delete(reference);
  }
}

test("外部服务替换保留待清理凭证并在后续读取时重试", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "kanban-external-service-"));
  const filePath = path.join(root, "external-services.json");
  const secrets = new FixtureSecrets();
  const store = new FileExternalServiceConfiguration(
    filePath,
    secrets,
    async () => undefined,
    () => new Date("2026-11-30T00:00:00.000Z"),
  );
  try {
    await store.saveAndVerify({
      coinGeckoDemoApiKey: "fixture-key-1",
      ethereumRpcUrl: "https://ethereum.example/rpc",
      bscRpcUrl: "https://bsc.example/rpc",
    });
    const original = JSON.parse(await readFile(filePath, "utf8")) as {
      coinGeckoDemoApiKeyReference: string;
    };
    secrets.failing.add(original.coinGeckoDemoApiKeyReference);

    await store.saveAndVerify({ coinGeckoDemoApiKey: "fixture-key-2" });

    const pending = JSON.parse(await readFile(filePath, "utf8")) as {
      pendingSecretReferences: string[];
    };
    assert.deepEqual(pending.pendingSecretReferences, [original.coinGeckoDemoApiKeyReference]);
    assert.equal(secrets.values.has(original.coinGeckoDemoApiKeyReference), true);

    secrets.failing.delete(original.coinGeckoDemoApiKeyReference);
    await store.status();

    const cleaned = JSON.parse(await readFile(filePath, "utf8")) as {
      pendingSecretReferences: string[];
    };
    assert.deepEqual(cleaned.pendingSecretReferences, []);
    assert.equal(secrets.values.has(original.coinGeckoDemoApiKeyReference), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("外部服务读取兼容旧格式且不会删除仍在使用的凭证", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "kanban-external-service-"));
  const filePath = path.join(root, "external-services.json");
  const secrets = new FixtureSecrets();
  const store = new FileExternalServiceConfiguration(
    filePath,
    secrets,
    async () => undefined,
  );
  try {
    await store.saveAndVerify({
      coinGeckoDemoApiKey: "fixture-key-1",
      ethereumRpcUrl: "https://ethereum.example/rpc",
      bscRpcUrl: "https://bsc.example/rpc",
    });
    const configuration = JSON.parse(await readFile(filePath, "utf8")) as {
      coinGeckoDemoApiKeyReference: string;
      ethereumRpcUrlReference: string;
      bscRpcUrlReference: string;
      verifiedAt: string;
    };
    await writeFile(
      filePath,
      JSON.stringify({
        version: 1,
        coinGeckoDemoApiKeyReference: configuration.coinGeckoDemoApiKeyReference,
        ethereumRpcUrlReference: configuration.ethereumRpcUrlReference,
        bscRpcUrlReference: configuration.bscRpcUrlReference,
        verifiedAt: configuration.verifiedAt,
      }),
    );
    await store.status();

    await writeFile(
      filePath,
      JSON.stringify({
        version: 1,
        coinGeckoDemoApiKeyReference: configuration.coinGeckoDemoApiKeyReference,
        ethereumRpcUrlReference: configuration.ethereumRpcUrlReference,
        bscRpcUrlReference: configuration.bscRpcUrlReference,
        verifiedAt: configuration.verifiedAt,
        pendingSecretReferences: [configuration.coinGeckoDemoApiKeyReference],
      }),
    );

    await store.status();

    const cleaned = JSON.parse(await readFile(filePath, "utf8")) as {
      pendingSecretReferences: string[];
    };
    assert.deepEqual(cleaned.pendingSecretReferences, []);
    assert.equal(
      secrets.values.has(configuration.coinGeckoDemoApiKeyReference),
      true,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
