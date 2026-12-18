import { PrismaService } from '../../../prisma/prisma.service';
import {
  BadRequestException,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';

export async function removeSelectshare(prisma: PrismaService, id: number) {
  const selectShare = await prisma.selectShare.findUnique({
    where: { id },
    include: {
      _count: {
        select: {
          shareActivities: true,
        },
      },
    },
  });
  if (!selectShare) throw new NotFoundException('selectshare not found');

  if (selectShare._count.shareActivities > 0) {
    throw new BadRequestException(
      'Cannot delete selectshare because it is in use by activities',
    );
  }

  await prisma.selectShare.delete({ where: { id } });
  return {
    statusCode: HttpStatus.OK,
    message: 'selectshare deleted successfully',
  };
}
