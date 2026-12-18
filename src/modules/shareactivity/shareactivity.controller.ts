import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ShareactivityService } from './shareactivity.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('shareactivities')
export class ShareactivityController {
  constructor(private readonly shareactivityService: ShareactivityService) {}

  @Get('edlapp')
  @Roles(7)
  edlApp(
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('search') search?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('categoryActId') categoryActId?: number,
  ) {
    return this.shareactivityService.edlApp({
      page,
      limit,
      search,
      startDate,
      endDate,
      categoryActId,
    });
  }

  @Get('edlcheckin')
  @Roles(7)
  edlCheckin(
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('search') search?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('categoryActId') categoryActId?: number,
    @Query('userId') userId?: number,
  ) {
    return this.shareactivityService.edlCheckin({
      page,
      limit,
      search,
      startDate,
      endDate,
      categoryActId,
      userId,
    });
  }
}
