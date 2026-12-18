import { IsNotEmpty, IsString } from 'class-validator';

export class CreateSelectshareDto {
  @IsString()
  @IsNotEmpty()
  name: string;
}
