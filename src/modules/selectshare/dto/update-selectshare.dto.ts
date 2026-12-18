import { PartialType } from '@nestjs/mapped-types';
import { CreateSelectshareDto } from './create-selectshare.dto';

export class UpdateSelectshareDto extends PartialType(CreateSelectshareDto) {}
