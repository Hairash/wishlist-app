import { sha1Hex } from './crypto';

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

/** Parses `cloudinary://API_KEY:API_SECRET@CLOUD_NAME` (the format Cloudinary's dashboard shows). */
export function parseCloudinaryUrl(value: string | undefined): CloudinaryConfig | null {
  const match = value?.trim().match(/^cloudinary:\/\/([^:]+):([^@]+)@([^/?#]+)/);
  if (!match) {
    return null;
  }
  return {
    apiKey: decodeURIComponent(match[1]),
    apiSecret: decodeURIComponent(match[2]),
    cloudName: match[3],
  };
}

/** Signed upload via Cloudinary's REST API; returns the image's `secure_url`. */
export async function uploadImage(config: CloudinaryConfig, file: File, folder: string): Promise<string> {
  const params: Record<string, string> = {
    folder,
    timestamp: String(Math.floor(Date.now() / 1000)),
    unique_filename: 'true',
    use_filename: 'true',
  };
  const toSign = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');

  const form = new FormData();
  for (const [key, value] of Object.entries(params)) {
    form.append(key, value);
  }
  form.append('api_key', config.apiKey);
  form.append('signature', await sha1Hex(toSign + config.apiSecret));
  form.append('file', file, file.name || 'upload');

  const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/upload`, {
    method: 'POST',
    body: form,
  });
  if (!response.ok) {
    throw new Error(`Cloudinary upload failed with HTTP ${response.status}: ${await response.text()}`);
  }
  const result = (await response.json()) as { secure_url?: unknown };
  if (typeof result.secure_url !== 'string' || !result.secure_url) {
    throw new Error('Cloudinary response did not include secure_url');
  }
  return result.secure_url;
}
