import { HttpStatus, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import * as fs from 'fs';
import * as path from 'path';

export async function removeSharecontent(prisma: PrismaService, id: number) {
  const shareContent = await prisma.shareContent.findUnique({ where: { id } });
  if (!shareContent) {
    throw new NotFoundException('sharecontent not found');
  }

  await prisma.shareContent.delete({ where: { id } });

  if (shareContent.shareImg) {
    const filePath = path.resolve(
      process.env.UPLOAD_BASE_PATH || '',
      'share',
      shareContent.shareImg,
    );

    try {
      await fs.promises.access(filePath, fs.constants.F_OK);
      await fs.promises.unlink(filePath);
    } catch (err) {
      console.error('Error deleting sharecontent image:', err);
    }
  }

  return {
    statusCode: HttpStatus.OK,
    message: 'sharecontent deleted successfully',
  };
}
