import { ImageResponse } from "next/og";
import { koeLogoDataUri, koeLogoSvg } from "./koe/logo";

export const alt = "koé";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#3e3efa" }}>
        <img src={koeLogoDataUri(koeLogoSvg("#ffffff"))} width={880} height={360} alt="koé" />
      </div>
    ),
    size,
  );
}
