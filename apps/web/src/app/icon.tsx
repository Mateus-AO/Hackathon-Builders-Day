import { ImageResponse } from "next/og";
import { koeLogoDataUri, koeLogoSvg } from "./koe/logo";

export const size = { width: 512, height: 512 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(<img src={koeLogoDataUri(koeLogoSvg("#ffffff", "#3e3efa"))} width={512} height={512} alt="koé" />, size);
}
