import { PartialType } from '@nestjs/mapped-types';
import { CreateSharecontentDto } from './create-sharecontent.dto';

export class UpdateSharecontentDto extends PartialType(CreateSharecontentDto) {}
