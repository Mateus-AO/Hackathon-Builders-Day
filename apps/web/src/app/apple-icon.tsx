import { ImageResponse } from "next/og";
import { koeLogoDataUri, koeLogoSvg } from "./koe/logo";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(<img src={koeLogoDataUri(koeLogoSvg("#ffffff", "#3e3efa"))} width={180} height={180} alt="koé" />, size);
}
