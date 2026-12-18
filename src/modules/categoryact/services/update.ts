import { PrismaService } from '../../../prisma/prisma.service';
import { UpdateCategoryactDto } from '../dto/update-categoryact.dto';
import { NotFoundException } from '@nestjs/common';

export async function updateCategoryact(
  prisma: PrismaService,
  id: number,
  updateCategoryactDto: UpdateCategoryactDto,
) {
  const categoryAct = await prisma.categoryAct.findUnique({ where: { id } });
  if (!categoryAct) throw new NotFoundException('categoryact not found');

  return prisma.categoryAct.update({
    where: { id },
    data: updateCategoryactDto,
  });
}
