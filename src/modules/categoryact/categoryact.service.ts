import { Injectable } from '@nestjs/common';
import { CreateCategoryactDto } from './dto/create-categoryact.dto';
import { UpdateCategoryactDto } from './dto/update-categoryact.dto';
import { PrismaService } from '../../prisma/prisma.service';
import { createCategoryact } from './services/create';
import { findAllCategoryact } from './services/findall';
import { findOneCategoryact } from './services/findone';
import { updateCategoryact } from './services/update';
import { updateStatusCategoryact } from './services/updateStatus';
import { removeCategoryact } from './services/remove';
import { selectCategoryact } from './services/selectCategoryact';

@Injectable()
export class CategoryactService {
  constructor(private prisma: PrismaService) {}

  create(createCategoryactDto: CreateCategoryactDto) {
    return createCategoryact(this.prisma, createCategoryactDto);
  }

  findAll() {
    return findAllCategoryact(this.prisma);
  }

  selectCategoryact() {
    return selectCategoryact(this.prisma);
  }

  findOne(id: number) {
    return findOneCategoryact(this.prisma, id);
  }

  update(id: number, updateCategoryactDto: UpdateCategoryactDto) {
    return updateCategoryact(this.prisma, id, updateCategoryactDto);
  }

  updateStatus(id: number, actived: string) {
    return updateStatusCategoryact(this.prisma, id, actived);
  }

  remove(id: number) {
    return removeCategoryact(this.prisma, id);
  }
}
