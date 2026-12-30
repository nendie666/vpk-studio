import { useId } from "react";
import mark from "./assets/mark.svg?raw";

// Each inline SVG needs its own gradient, even when a dialog covers the header.
export default function Mark({ size }: { size: number | string }) {
  const gradient = useId();
  return <span aria-hidden className="studio-mark" style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: mark.replace(/vpkSpectrum/g, gradient) }} />;
}
