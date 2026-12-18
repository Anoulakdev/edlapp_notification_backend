import { HttpStatus, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';

export async function updateStatusCategoryact(
  prisma: PrismaService,
  id: number,
  actived: string,
) {
  const categoryAct = await prisma.categoryAct.findUnique({ where: { id } });
  if (!categoryAct) throw new NotFoundException('categoryact not found');

  await prisma.categoryAct.update({
    where: { id },
    data: { actived: actived === 'true' },
  });

  return {
    statusCode: HttpStatus.OK,
    message: 'Update status successfully',
  };
}
