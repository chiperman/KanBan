import { accountHref } from "./portfolio-navigation";
import { SettingsDisclosure } from "./settings-disclosure";
import { VibeDisclosure } from "@/ui/vibe/vibe-disclosure";
import type { CollectionStatus } from "@/server/background-collection";
import { FULL_REFRESH_INTERVAL_MS } from "@/shared/asset-refresh-policy";
import { sourceSyncFailureReason } from "@/ui/asset-source-status";
import { formatShanghaiDateTime } from "@/ui/shanghai-date-time";
import { VibeStatusTag } from "@/ui/vibe/vibe-data-instrument";
import { VibeEntityLink } from "@/ui/vibe/vibe-entity-link";
import { VibeLink } from "./vibe/vibe-button";
import { VibeNotice } from "@/ui/vibe/vibe-notice";

const time = (value: string | null) => value && Number.isFinite(Date.parse(value))
  ? formatShanghaiDateTime(value)
  : "暂无记录";

function collectionSourceState(source: CollectionStatus["sources"][number]) {
  if (source.sync.error !== null) {
    return { label: "同步失败", tone: "error" as const, reason: sourceSyncFailureReason(source), priority: 2 };
  }
  if (source.sync.status === "expired") {
    return { label: "待更新", tone: "warning" as const, reason: null, priority: 1 };
  }
  return source.observedAt
    ? { label: "今日已覆盖", tone: "success" as const, reason: null, priority: 0 }
    : { label: "今日未覆盖", tone: "muted" as const, reason: null, priority: 0 };
}

export function BackgroundCollectionSettings({ status }: { status: CollectionStatus | null }) {
  const report = status?.state?.report;
  const running = status?.health === "running";
  const timestamps = [
    { label: "最近检查", value: status?.state?.checkedAt },
    { label: "最近批次完成", value: status?.state?.reportAt },
    { label: "最近全量成功", value: status?.state?.lastFullSuccessAt },
    { label: "今日首次完整覆盖", value: status?.firstCompleteAt },
  ].filter(({ value }) => Boolean(value));

  const failure = status?.state?.error || status?.health === "stopped";
  return (
    <>
      <div className="settings-row" id="background-collection-title">
        <span>自动采集</span>
        <span className="settings-row__value">
          {failure ? <VibeStatusTag tone="error">{status?.state?.error ? "最近执行失败" : "检查已中断"}</VibeStatusTag>
            : !status ? "当前环境不可用" : running ? "近期有检查" : "暂无运行记录"}
        </span>
      </div>
      {status && <>
        <div className="settings-row">
          <span>采集频率</span>
          <span className="settings-row__value">每 {FULL_REFRESH_INTERVAL_MS / 60_000} 分钟全量采集</span>
        </div>
        <SettingsDisclosure
          className="background-collection"
          id="collection-records"
          title="最近采集"
          summary={<>
            {time(status.state?.reportAt ?? null)}
            {!!report?.failureCount && <VibeStatusTag tone="error">失败 {report.failureCount}</VibeStatusTag>}
            {!!report?.supersededCount && <VibeStatusTag tone="warning">占用或已丢弃 {report.supersededCount}</VibeStatusTag>}
          </>}
        >
          {failure && <VibeNotice tone="error">请检查来源状态与本机后台日志。</VibeNotice>}
          <dl className="background-collection__overview">
            <div>
              <dt>下次采集计划</dt>
              <dd className="background-collection__next">
                {status.nextCollectionAt ? time(status.nextCollectionAt) : "暂无自动来源"}
                <span className="background-collection__hint">{running ? "每分钟检查到期任务" : "计划执行需后台保持运行"}</span>
              </dd>
            </div>
            <div>
              <dt>最近批次</dt>
              <dd className="background-collection__batch">
                {report ? <span>成功 {report.successCount}</span> : "暂无记录"}
                <VibeLink href="#source-checks-title" variant="text" size="compact">数据检查</VibeLink>
              </dd>
            </div>
          </dl>
          {timestamps.length > 0 ? (
            <dl className="background-collection__timestamps">
              {timestamps.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{time(value ?? null)}</dd></div>)}
              {!status.firstCompleteAt && status.sources.length > 0 ? <div><dt>今日首次完整覆盖</dt><dd>尚未形成完整基准</dd></div> : null}
            </dl>
          ) : <p className="background-collection__empty">暂无后台采集记录。</p>}
          <VibeDisclosure className="background-collection__rules" summary="采集规则与数据口径">
            <div className="background-collection__rule-list">
              <p><strong>运行与补试</strong><span>每分钟检查到期任务。失败来源在本轮开始后第 5、15 分钟补试。最近三分钟内有检查仅表示后台近期运行，不代表采集成功。</span></p>
              <p><strong>后台运行</strong><span>关闭网页或网页登录过期不影响采集；来源授权失效仍需重新授权。睡眠或关机期间不采集，恢复后检查到期任务，不补造过去数据。</span></p>
              <p><strong>数据口径</strong><span>同日各来源累计保留最新有效观测，各来源的观测时间可能不同，后续失败不撤销已有观测。正式日结继续使用独立收盘口径。以上时间均为上海时间。</span></p>
            </div>
          </VibeDisclosure>
        </SettingsDisclosure>
      </>}
    </>
  );
}

export function CollectionSources({ status }: { status: CollectionStatus }) {
  const sources = status.sources
    .map(source => ({ source, state: collectionSourceState(source) }))
    .sort((left, right) => right.state.priority - left.state.priority);
  const observed = sources.filter(({ source }) => source.observedAt !== null).length;
  const total = sources.length;
  const attentionCount = sources.filter(({ state }) => state.priority > 0).length;
  return (
    <div className="background-collection">
      <VibeDisclosure className="data-maintenance-disclosure"
        summary={(
          <>
            来源采集状态 · 今日覆盖 {observed} / {total}
            {attentionCount > 0 ? <span className="background-collection__attention">{attentionCount} 个来源需检查</span> : null}
          </>
        )}
      >
        {total ? <ul className="background-collection__source-list">
          {sources.map(({ source, state }) => <li className="background-collection__source" key={source.id}>
            <div>
              <div className="background-collection__source-name">
                <VibeEntityLink href={accountHref(source.id, "/settings?view=data#source-checks-title")}>{source.label}</VibeEntityLink>
                <VibeStatusTag tone={state.tone}>{state.label}</VibeStatusTag>
              </div>
              {state.reason ? <p className="background-collection__source-error">{state.reason}</p> : null}
            </div>
            <dl className="background-collection__source-times">
              <div><dt>今日有效观测</dt><dd>{source.observedAt ? time(source.observedAt) : "尚无有效观测"}</dd></div>
              <div><dt>最近成功同步</dt><dd>{time(source.sync.lastSuccessfulAt)}</dd></div>
            </dl>
          </li>)}
        </ul> : <p className="background-collection__empty">暂无自动来源。</p>}
      </VibeDisclosure>

    </div>
  );
}
