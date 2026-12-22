import { IsInt, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateSharecontentDto {
  @IsOptional()
  @IsString()
  content?: string;

  @IsOptional()
  @IsString()
  shareImg?: string;

  @Type(() => Number)
  @IsInt()
  @IsNotEmpty()
  activityId: number;

  @Type(() => Number)
  @IsInt()
  @IsNotEmpty()
  userCheckinId: number;

  @IsString()
  @IsNotEmpty()
  fullName: string;

  @IsString()
  @IsNotEmpty()
  empCode: string;

  @IsString()
  @IsNotEmpty()
  position: string;

  @IsString()
  @IsNotEmpty()
  department: string;
}
