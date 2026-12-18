import { Injectable } from '@nestjs/common';
import { CreateSelectshareDto } from './dto/create-selectshare.dto';
import { UpdateSelectshareDto } from './dto/update-selectshare.dto';
import { PrismaService } from '../../prisma/prisma.service';
import { createSelectshare } from './services/create';
import { findAllSelectshare } from './services/findall';
import { findOneSelectshare } from './services/findone';
import { updateSelectshare } from './services/update';
import { removeSelectshare } from './services/remove';
import { selectSelectshare } from './services/selectSelectshare';

@Injectable()
export class SelectshareService {
  constructor(private prisma: PrismaService) {}

  create(createSelectshareDto: CreateSelectshareDto) {
    return createSelectshare(this.prisma, createSelectshareDto);
  }

  findAll() {
    return findAllSelectshare(this.prisma);
  }

  selectSelectshare() {
    return selectSelectshare(this.prisma);
  }

  findOne(id: number) {
    return findOneSelectshare(this.prisma, id);
  }

  update(id: number, updateSelectshareDto: UpdateSelectshareDto) {
    return updateSelectshare(this.prisma, id, updateSelectshareDto);
  }

  remove(id: number) {
    return removeSelectshare(this.prisma, id);
  }
}
