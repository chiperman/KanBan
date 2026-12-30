export const tzzbPrivateMask = "••••••";

export function tzzbPrivateText(value: string, visible: boolean) {
  return visible ? value : tzzbPrivateMask;
}
