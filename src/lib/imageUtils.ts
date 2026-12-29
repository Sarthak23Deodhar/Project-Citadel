/**
 * Compresses image files client-side so base64 payloads stay comfortably under
 * Firestore's 1 MiB document limit while retaining diagnostic visual detail.
 */
export interface PreparedMedia {
  aiBase64: string;
  aiMimeType: string;
  firestoreBase64?: string;
  firestoreMimeType?: string;
  sizeBytes: number;
  truncatedForStorage: boolean;
}

const MAX_FIRESTORE_BASE64_CHARS = 350_000; // ~260 KB raw, safe inside a 1 MiB Firestore doc
const MAX_AI_BASE64_CHARS = 5_500_000; // ~4.1 MB raw for /api/triage

function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read media file'));
    reader.readAsDataURL(file);
  });
}

async function compressImageToJpeg(file: File, maxDim: number, quality: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          reject(new Error('Canvas context unavailable'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        URL.revokeObjectURL(url);
        resolve(dataUrl.split(',')[1] || '');
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to decode image'));
    };
    img.src = url;
  });
}

export async function prepareEmergencyMedia(file: File): Promise<PreparedMedia> {
  if (file.type.startsWith('image/')) {
    const aiBase64 = await compressImageToJpeg(file, 1280, 0.82);
    let firestoreBase64 = aiBase64;
    if (firestoreBase64.length > MAX_FIRESTORE_BASE64_CHARS) {
      firestoreBase64 = await compressImageToJpeg(file, 720, 0.65);
    }
    if (firestoreBase64.length > MAX_FIRESTORE_BASE64_CHARS) {
      firestoreBase64 = await compressImageToJpeg(file, 480, 0.52);
    }
    return {
      aiBase64,
      aiMimeType: 'image/jpeg',
      firestoreBase64: firestoreBase64.length <= MAX_FIRESTORE_BASE64_CHARS ? firestoreBase64 : undefined,
      firestoreMimeType: firestoreBase64.length <= MAX_FIRESTORE_BASE64_CHARS ? 'image/jpeg' : undefined,
      sizeBytes: file.size,
      truncatedForStorage: firestoreBase64.length > MAX_FIRESTORE_BASE64_CHARS,
    };
  }

  // Video attachment
  const rawBase64 = await fileToBase64(file);
  if (rawBase64.length > MAX_AI_BASE64_CHARS) {
    throw new Error('Video attachment is too large (max ~4 MB). Please trim or attach a photo instead.');
  }

  return {
    aiBase64: rawBase64,
    aiMimeType: file.type || 'video/mp4',
    firestoreBase64: rawBase64.length <= MAX_FIRESTORE_BASE64_CHARS ? rawBase64 : undefined,
    firestoreMimeType: rawBase64.length <= MAX_FIRESTORE_BASE64_CHARS ? file.type : undefined,
    sizeBytes: file.size,
    truncatedForStorage: rawBase64.length > MAX_FIRESTORE_BASE64_CHARS,
  };
}
