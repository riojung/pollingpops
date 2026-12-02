/** A one-page synthetic scan. The numbers exist only as pixels in a PDF image object. */
export function imageOnlyPdf() {
  const rows = [
    "11111 11111 10001",
    "00001 10000 00010",
    "11111 11111 00100",
    "10000 00001 01000",
    "11111 11111 10001",
  ];
  const image =
    rows.map((row) => [...row].map((pixel) => (pixel === "1" ? "00" : "ff")).join("")).join("") +
    ">";
  const paint = "q 170 0 0 50 20 35 cm /Scan Do Q";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 210 120] /Resources << /XObject << /Scan 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${paint.length} >>\nstream\n${paint}\nendstream`,
    `<< /Type /XObject /Subtype /Image /Width 17 /Height 5 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length ${image.length} >>\nstream\n${image}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "ascii");
}
