import { PrismaService } from '../../../prisma/prisma.service';
import {
  BadRequestException,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';

export async function removeCategoryact(prisma: PrismaService, id: number) {
  const categoryAct = await prisma.categoryAct.findUnique({
    where: { id },
    include: {
      _count: {
        select: {
          activities: true,
        },
      },
    },
  });
  if (!categoryAct) throw new NotFoundException('categoryact not found');

  if (categoryAct._count.activities > 0) {
    throw new BadRequestException(
      'Cannot delete categoryact because it is in use by activities',
    );
  }

  await prisma.categoryAct.delete({ where: { id } });
  return {
    statusCode: HttpStatus.OK,
    message: 'categoryact deleted successfully',
  };
}
