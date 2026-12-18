import { PrismaService } from '../../../prisma/prisma.service';
import { UpdateSelectshareDto } from '../dto/update-selectshare.dto';
import { NotFoundException } from '@nestjs/common';

export async function updateSelectshare(
  prisma: PrismaService,
  id: number,
  updateSelectshareDto: UpdateSelectshareDto,
) {
  const selectShare = await prisma.selectShare.findUnique({ where: { id } });
  if (!selectShare) throw new NotFoundException('selectshare not found');

  return prisma.selectShare.update({
    where: { id },
    data: updateSelectshareDto,
  });
}
