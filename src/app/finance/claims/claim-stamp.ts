export async function readClaimStamp(file: File): Promise<string> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)
      || file.size === 0 || file.size > 5 * 1024 * 1024) {
    throw new Error("اختر صورة ختم بصيغة PNG أو JPG أو WebP بحجم لا يتجاوز 5 ميغابايت.");
  }

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 512 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("تعذّر تجهيز صورة الختم.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}
