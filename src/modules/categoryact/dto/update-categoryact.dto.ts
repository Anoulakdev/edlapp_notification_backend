import { PartialType } from '@nestjs/mapped-types';
import { CreateCategoryactDto } from './create-categoryact.dto';

export class UpdateCategoryactDto extends PartialType(CreateCategoryactDto) {}
