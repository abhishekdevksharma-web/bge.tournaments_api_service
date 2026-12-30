import { z } from 'zod';
import jwt from 'jsonwebtoken';
import { HttpError } from './http-error.js';

const phoneEmailJwtPayloadSchema = z.object({
  country_code: z.string().min(1).max(8),
  phone_no: z.string().min(1).max(32),
  first_name: z.string().trim().max(60).nullish(),
  last_name: z.string().trim().max(60).nullish(),
}).passthrough();

const phoneEmailUserSchema = z.object({
  user_country_code: z.string().min(1).max(8),
  user_phone_number: z.string().min(1).max(32),
  user_first_name: z.string().trim().max(60).nullish(),
  user_last_name: z.string().trim().max(60).nullish(),
}).passthrough();

const phoneEmailGetUserSchema = z.object({
  status: z.literal(200),
  country_code: z.string().min(1).max(8),
  phone_no: z.string().min(1).max(32),
  ph_email_jwt: z.string().min(1).max(4096),
}).passthrough();

function logVerificationFailure(
  reason: string,
  details: Record<string, string | number | boolean> = {},
) {
  console.warn('[phone-email] Verification failed.', { reason, ...details });
}

export type VerifiedPhone = {
  phone: string;
  displayName?: string;
};

export function normalizePhoneNumber(value: string): string | null {
  const normalized = value.trim().replace(/[\s()-]/g, '');
  return /^\+[1-9]\d{7,14}$/.test(normalized) ? normalized : null;
}

function normalizeProviderPhone(countryCode: string, phoneNumber: string): string | null {
  const countryDigits = countryCode.replace(/\D/g, '');
  const phoneDigits = phoneNumber.replace(/\D/g, '');
  if (!countryDigits || !phoneDigits) return null;

  const digits = phoneDigits.startsWith(countryDigits)
    ? phoneDigits
    : `${countryDigits}${phoneDigits}`;
  return normalizePhoneNumber(`+${digits}`);
}

async function readBoundedResponse(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        logVerificationFailure('user-json-response-too-large');
        await reader.cancel();
        throw new HttpError(502, 'Phone verification returned an invalid response.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
}

export function verifyPhoneEmailJwt(
  token: string,
  apiKey: string | undefined,
): VerifiedPhone {
  const normalizedApiKey = apiKey?.trim();
  if (!normalizedApiKey) {
    logVerificationFailure('server-api-key-not-configured');
    throw new HttpError(503, 'Phone verification is not configured on the server.');
  }
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) {
    logVerificationFailure('jwt-format-invalid');
    throw new HttpError(400, 'The phone verification response is invalid.');
  }

  let payload: string | jwt.JwtPayload;
  try {
    payload = jwt.verify(token, normalizedApiKey, {
      algorithms: ['HS256', 'HS384', 'HS512'],
    });
  } catch (cause) {
    logVerificationFailure('jwt-signature-or-claims-invalid', {
      errorName: cause instanceof Error ? cause.name : 'unknown',
    });
    throw new HttpError(401, 'Phone number verification failed. Please try again.');
  }

  const parsed = phoneEmailJwtPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    logVerificationFailure('jwt-phone-fields-invalid', {
      invalidFields: parsed.error.issues.map((issue) => issue.path.join('.')).join(','),
    });
    throw new HttpError(401, 'Phone number verification failed. Please try again.');
  }

  const phone = normalizeProviderPhone(parsed.data.country_code, parsed.data.phone_no);
  if (!phone) {
    logVerificationFailure('jwt-phone-format-invalid');
    throw new HttpError(502, 'Phone verification returned an invalid phone number.');
  }

  const providerName = [parsed.data.first_name, parsed.data.last_name]
    .filter((name): name is string => Boolean(name))
    .join(' ')
    .slice(0, 60)
    .trim();

  console.info('[phone-email] Signed JWT verification succeeded.', {
    nameProvided: providerName.length >= 2,
  });
  return {
    phone,
    ...(providerName.length >= 2 ? { displayName: providerName } : {}),
  };
}

export async function verifyPhoneEmailUserJson(userJsonUrl: string): Promise<VerifiedPhone> {
  let url: URL;
  try {
    url = new URL(userJsonUrl);
  } catch {
    logVerificationFailure('user-json-url-invalid');
    throw new HttpError(400, 'The phone verification response is invalid.');
  }

  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'user.phone.email' ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/user_[\w-]+\.json$/.test(url.pathname)
  ) {
    logVerificationFailure('user-json-url-not-allowed');
    throw new HttpError(400, 'The phone verification response is invalid.');
  }

  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
    });
  } catch (cause) {
    logVerificationFailure('user-json-fetch-failed', {
      errorName: cause instanceof Error ? cause.name : 'unknown',
    });
    throw new HttpError(502, 'Phone verification could not be confirmed. Please try again.');
  }

  if (!response.ok) {
    logVerificationFailure('user-json-provider-rejected', {
      providerStatus: response.status,
    });
    throw new HttpError(401, 'Phone number verification failed. Please try again.');
  }

  let payload: unknown;
  try {
    const body = await readBoundedResponse(response, 16_384);
    payload = JSON.parse(body);
  } catch (cause) {
    if (cause instanceof HttpError) throw cause;
    logVerificationFailure('user-json-response-invalid', {
      errorName: cause instanceof Error ? cause.name : 'unknown',
    });
    throw new HttpError(502, 'Phone verification returned an invalid response.');
  }

  const parsed = phoneEmailUserSchema.safeParse(payload);
  if (!parsed.success) {
    logVerificationFailure('user-json-phone-fields-invalid', {
      invalidFields: parsed.error.issues.map((issue) => issue.path.join('.')).join(','),
    });
    throw new HttpError(401, 'Phone number verification failed. Please try again.');
  }

  const phone = normalizeProviderPhone(
    parsed.data.user_country_code,
    parsed.data.user_phone_number,
  );
  if (!phone) {
    logVerificationFailure('user-json-phone-format-invalid');
    throw new HttpError(502, 'Phone verification returned an invalid phone number.');
  }

  const providerName = [parsed.data.user_first_name, parsed.data.user_last_name]
    .filter((name): name is string => Boolean(name))
    .join(' ')
    .slice(0, 60)
    .trim();

  console.info('[phone-email] User JSON verification succeeded.', {
    nameProvided: providerName.length >= 2,
  });
  return {
    phone,
    ...(providerName.length >= 2 ? { displayName: providerName } : {}),
  };
}

export async function verifyPhoneEmailWebAccessToken(
  accessToken: string,
  clientId: string,
  apiKey: string | undefined,
): Promise<VerifiedPhone> {
  if (!apiKey?.trim()) {
    logVerificationFailure('server-api-key-not-configured');
    throw new HttpError(503, 'Phone verification is not configured on the server.');
  }

  let response: Response;
  try {
    response = await fetch('https://eapi.phone.email/getuser', {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: new URLSearchParams({ access_token: accessToken, client_id: clientId }),
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
    });
  } catch (cause) {
    logVerificationFailure('web-token-lookup-failed', {
      errorName: cause instanceof Error ? cause.name : 'unknown',
    });
    throw new HttpError(502, 'Phone verification could not be confirmed. Please try again.');
  }

  if (!response.ok) {
    logVerificationFailure('web-token-provider-rejected', {
      providerStatus: response.status,
    });
    throw new HttpError(401, 'Phone number verification failed. Please try again.');
  }

  let payload: unknown;
  try {
    payload = JSON.parse(await readBoundedResponse(response, 16_384));
  } catch (cause) {
    if (cause instanceof HttpError) throw cause;
    logVerificationFailure('web-token-response-invalid', {
      errorName: cause instanceof Error ? cause.name : 'unknown',
    });
    throw new HttpError(502, 'Phone verification returned an invalid response.');
  }

  const parsed = phoneEmailGetUserSchema.safeParse(payload);
  if (!parsed.success) {
    logVerificationFailure('web-token-provider-payload-invalid', {
      invalidFields: parsed.error.issues.map((issue) => issue.path.join('.')).join(','),
    });
    throw new HttpError(401, 'Phone number verification failed. Please try again.');
  }

  const verified = verifyPhoneEmailJwt(parsed.data.ph_email_jwt, apiKey);
  const responsePhone = normalizeProviderPhone(
    parsed.data.country_code,
    parsed.data.phone_no,
  );
  if (!responsePhone || responsePhone !== verified.phone) {
    logVerificationFailure('web-token-phone-mismatch');
    throw new HttpError(401, 'Phone number verification failed. Please try again.');
  }
  return verified;
}
