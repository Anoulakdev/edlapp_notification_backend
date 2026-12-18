import { PartialType } from '@nestjs/mapped-types';
import { CreateShareactivityDto } from './create-shareactivity.dto';

export class UpdateShareactivityDto extends PartialType(
  CreateShareactivityDto,
) {}
