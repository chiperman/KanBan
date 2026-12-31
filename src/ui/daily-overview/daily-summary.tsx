import { use, useEffect, useId, useRef, useState } from "react";
import { availableSnapshots } from "@/domain/portfolio-snapshots";
import { PortfolioDetails } from "../portfolio-details";
import type { ProfitColorScheme } from "../profit-color-scheme";
import { VibeButton, VibeLink } from "../vibe/vibe-button";
import { VibeIcon } from "../vibe/vibe-icon";
import { VibeDialog } from "../vibe/vibe-dialog";
import { dailySummary, latestReading, type Sample, type Summary, type SummaryInput } from "./summary-model";

type Options = { visible: boolean; demo: boolean; scheme: ProfitColorScheme };

export function DailySummary(props: SummaryInput & Options) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<Summary | null>();
  // 首屏只保留月初前一条记录。较早的总结从后台补齐的明细中取前值。
  const needsHistory = !!props.history.since && props.snapshots.length < 7;
  const details = needsHistory ? use(PortfolioDetails) : null;
  const [waiting, setWaiting] = useState(false);
  const [hidden, setHidden] = useState(false);
  const readings = useRef<{ scope: string; points: Sample[] }>({ scope: "", points: [] });
  const reading = latestReading(props);
  const scope = reading?.scope;
  const time = reading?.sample?.time;
  const amount = reading?.sample?.amount;
  useEffect(() => {
    if (!scope || time == null || amount == null) return;
    if (scope !== readings.current.scope) readings.current = { scope, points: [] };
    const points = readings.current.points;
    if (points.at(-1)?.time === time) points.pop();
    points.push({ time, amount });
  }, [scope, time, amount]);

  const [allowed, setAllowed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const title = useId();
  const guarded = !props.visible && !allowed;
  const imageKey = [hidden, attempt, props.scheme, props.demo].join("-");
  const [image, setImage] = useState<{ key: string; url?: string }>();
  const url = image?.key === imageKey ? image.url : undefined;
  const { demo, scheme } = props;
  useEffect(() => {
    if (!preview || guarded) return;
    let disposed = false;
    let objectUrl: string | undefined;
    import("./summary-image").then(({ summaryImage }) => summaryImage(preview, hidden, demo, scheme))
      .then(blob => {
        if (disposed) return;
        objectUrl = URL.createObjectURL(blob);
        setImage({ key: imageKey, url: objectUrl });
      }).catch(() => {
        if (!disposed) setImage({ key: imageKey });
      });
    return () => {
      disposed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [preview, guarded, hidden, imageKey, demo, scheme]);

  function open() {
    const history = details?.history ?? props.history;
    if (needsHistory && history.since) {
      setWaiting(true);
      return;
    }
    setWaiting(false);
    setAllowed(false);
    if (!props.visible) setHidden(true);
    const snapshots = history === props.history ? props.snapshots : availableSnapshots(history, props.currency);
    setPreview(dailySummary({ ...props, snapshots, history }, readings.current.scope === scope ? readings.current.points : []));
  }

  useEffect(() => {
    if (waiting && (!needsHistory || details?.history && !details.history.since)) open();
  }, [waiting, needsHistory, details?.history]);

  function close() {
    setWaiting(false);
    setPreview(undefined);
    setImage(undefined);
  }

  return <>
    <VibeButton ref={trigger} type="button" className="daily-summary-trigger" size="compact" variant="text"
      aria-haspopup="dialog" onClick={open}>
      <VibeIcon name="image" />每日总结
    </VibeButton>
    {(waiting || preview !== undefined) && <VibeDialog title="每日总结" titleId={title} className="daily-summary-dialog"
      onClose={close} finalFocus={() => trigger.current}
      headerActions={<VibeButton type="button" variant="text" size="compact" shape="square" aria-label="关闭每日总结" onClick={close}>
        <VibeIcon name="close" />
      </VibeButton>}
      actions={!preview ? <VibeButton type="button" onClick={close}>返回总览</VibeButton> :
        guarded ? <VibeButton type="button" variant="primary" onClick={() => setAllowed(true)}>预览百分比版</VibeButton> : <>
          <VibeButton type="button" onClick={() => { setImage(undefined); setHidden(value => !value); }}>
            <VibeIcon name={hidden ? "eye" : "eye-off"} />{hidden ? "显示金额" : "隐藏金额"}
          </VibeButton>
          {url ? <VibeLink href={url} variant="primary" download={`KanBan-${preview.day}-${hidden ? "比例" : preview.currency}${demo ? "-示例" : ""}.png`}>
            <VibeIcon name="download" />保存图片
          </VibeLink> : image?.key === imageKey ?
            <VibeButton type="button" onClick={() => setAttempt(a => a + 1)}>重新生成</VibeButton> :
            <VibeButton type="button" disabled>生成图片中…</VibeButton>}
        </>}>
      {waiting ? details?.historyStatus : !preview ? <p>暂无完整资产快照。请返回总览刷新账户，待各来源同步完成后再试。</p> :
        guarded ? <p>首页已隐藏关键信息。百分比版将显示账户名称和变化率。</p> : <>
          {preview.day !== props.currentDay && <p>今天暂无完整快照，以下是 {preview.day} 的总结。</p>}
          {url ? <img className="daily-summary-image" src={url} alt={preview.day + " 资产总结，" +
            (hidden ? "仅显示账户名称和变化率" : "包含总资产、账户余额和变动金额")} /> :
            <p role="status">{image?.key === imageKey ? "图片生成失败，请重新生成。" : "正在生成每日总结…"}</p>}
        </>}
    </VibeDialog>}
  </>;
}
