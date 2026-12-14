import { BadRequestException } from '@nestjs/common';

export const COMPANY_CODE_ITEM_REGEX = /^[A-Za-z0-9_-]{1,50}$/;
export const MAX_COMPANY_CODES_COLUMN_LENGTH = 500;

export function parseCompanyCodes(input?: string | string[] | null): string[] {
  if (input === undefined || input === null) {
    return [];
  }

  const rawParts = Array.isArray(input)
    ? input.flatMap((entry) => String(entry ?? '').split(/[,;\s]+/))
    : String(input).split(/[,;\s]+/);

  const seen = new Set<string>();
  const result: string[] = [];

  for (const part of rawParts) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    result.push(trimmed);
  }

  return result;
}

export function validateAndNormalizeCompanyCodes(
  input?: string | string[] | null,
): string[] {
  const codes = parseCompanyCodes(input);
  for (const code of codes) {
    if (!COMPANY_CODE_ITEM_REGEX.test(code)) {
      throw new BadRequestException(
        `Código de empresa SysPlus inválido ("${code}"). Solo se permiten letras, números, guiones o guion bajo (máx. 50 caracteres por código).`,
      );
    }
  }

  const serialized = codes.join(',');
  if (serialized.length > MAX_COMPANY_CODES_COLUMN_LENGTH) {
    throw new BadRequestException(
      `La lista de códigos de empresa SysPlus excede el límite permitido (${MAX_COMPANY_CODES_COLUMN_LENGTH} caracteres).`,
    );
  }

  return codes;
}

export function serializeCompanyCodes(codes: string[]): string | null {
  return codes.length > 0 ? codes.join(',') : null;
}
