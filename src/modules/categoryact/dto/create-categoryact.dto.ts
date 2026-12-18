import { IsNotEmpty, IsString } from 'class-validator';

export class CreateCategoryactDto {
  @IsString()
  @IsNotEmpty()
  name: string;
}
