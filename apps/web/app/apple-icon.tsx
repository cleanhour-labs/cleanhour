// The mark for iOS home screens, drawn as a 180 px PNG. iOS rounds the corners itself.
import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: 180, height: 180, display: "flex", position: "relative", background: "#15161a" }}>
        <div style={{ position: "absolute", left: 36, top: 67, width: 108, height: 55, background: "#f2b533", borderTopLeftRadius: 54, borderTopRightRadius: 54 }} />
        <div style={{ position: "absolute", left: 0, top: 121, width: 180, height: 59, background: "#1e7a4e" }} />
      </div>
    ),
    size,
  );
}
