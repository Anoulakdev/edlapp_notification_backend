import {
  IsArray,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
} from 'class-validator';
import { Transform } from 'class-transformer';

export class CreateActivityDto {
  @IsString()
  @IsNotEmpty()
  title: string;

  @IsString()
  @IsNotEmpty()
  content: string;

  @IsOptional()
  @IsString()
  startDate?: string;

  @IsOptional()
  @IsString()
  endDate?: string;

  @IsOptional()
  @IsString()
  location?: string;

  @IsOptional()
  @IsString()
  actFile?: string;

  @IsOptional()
  @IsString()
  facebookLink?: string;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined) return undefined;
    if (value === '' || value === null || value === 'null') return null;
    return Number(value);
  })
  @IsInt()
  categoryActId?: number | null;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined) return undefined;
    if (value === '' || value === null || value === 'null') return [];
    if (Array.isArray(value)) {
      return value.map((v) => Number(v)).filter((n) => !Number.isNaN(n));
    }
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed) return [];
      if (trimmed.startsWith('[')) {
        try {
          const parsed: unknown = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            return parsed.map((v) => Number(v)).filter((n) => !Number.isNaN(n));
          }
        } catch {
          return [];
        }
      }
      return trimmed
        .split(',')
        .map((v) => Number(v.trim()))
        .filter((n) => !Number.isNaN(n));
    }
    const num = Number(value);
    return Number.isNaN(num) ? [] : [num];
  })
  @IsArray()
  @IsInt({ each: true })
  selectShareIds?: number[];
}
