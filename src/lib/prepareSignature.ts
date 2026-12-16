export async function prepareSignature(file: File) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
    throw new Error("format");
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 900 / img.width, 450 / img.height);
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("image");
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    const signature = canvas.toDataURL("image/png");
    if (signature.length > 700000) throw new Error("size");
    return signature;
  } finally {
    URL.revokeObjectURL(url);
  }
}
