import { PrismaService } from '../../../prisma/prisma.service';
import { NotFoundException } from '@nestjs/common';

export async function findOneCategoryact(prisma: PrismaService, id: number) {
  const categoryAct = await prisma.categoryAct.findUnique({ where: { id } });
  if (!categoryAct) throw new NotFoundException('categoryact not found');
  return categoryAct;
}
