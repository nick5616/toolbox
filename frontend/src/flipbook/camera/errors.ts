import { CameraError } from "../types";

/** Maps a getUserMedia failure to the four codes of SPEC §9 (camera and microphone alike). */
export function mapMediaError(e: unknown, what: "camera" | "microphone" = "camera"): CameraError {
  if (e instanceof CameraError) return e;
  const name = typeof e === "object" && e !== null && "name" in e ? String((e as { name: unknown }).name) : "";
  const msg = e instanceof Error && e.message ? e.message : String(e);
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return new CameraError("denied", `Toolbox isn't allowed to use the ${what}.`);
    case "NotFoundError":
    case "OverconstrainedError":
    case "DevicesNotFoundError":
      return new CameraError("notFound", what === "camera" ? "No camera found" : "No microphone found");
    case "NotReadableError":
    case "TrackStartError":
      return new CameraError("inUse", `The ${what} is being used by another app.`);
    default:
      return new CameraError("failed", msg || `The ${what} couldn't start.`);
  }
}
