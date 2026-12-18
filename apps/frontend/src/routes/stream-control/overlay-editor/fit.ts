export interface Box {
  width: number;
  height: number;
}

/** How an overlay of a fixed size sits in the preview: scaled down to fit (never up), centred. */
export function fitScale(
  width: number,
  height: number,
  box: Box,
): { scale: number; left: number; top: number } {
  const scale = Math.max(0, Math.min(1, box.width / width, box.height / height));
  return {
    scale,
    left: Math.max(0, (box.width - width * scale) / 2),
    top: Math.max(0, (box.height - height * scale) / 2),
  };
}
