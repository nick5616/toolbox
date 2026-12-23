/** One printing press for every sheet in the window (it holds a WebGL context). */
import { createPress, type Press, type PressPrint, type PressState } from "@/blocks/looks/press";

let press: Press | null = null;
const shared = (): Press => (press ??= createPress({ keep: 32 }));

export function printOn(canvas: HTMLCanvasElement, print: PressPrint, width: number, state: PressState = {}): void {
  const g = canvas.getContext("2d");
  if (!g) return;
  const sheet = shared().render(print, width, state);
  if (canvas.width !== sheet.width) canvas.width = sheet.width;
  if (canvas.height !== sheet.height) canvas.height = sheet.height;
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.drawImage(sheet, 0, 0);
}

export function pullSheet(print: PressPrint, width: number): HTMLCanvasElement {
  return shared().render(print, width);
}
