import {
  Controller,
  Get,
  Post,
  Body,
  Put,
  Param,
  Delete,
  UseGuards,
  Query,
  ParseIntPipe,
} from '@nestjs/common';
import { CategoryactService } from './categoryact.service';
import { CreateCategoryactDto } from './dto/create-categoryact.dto';
import { UpdateCategoryactDto } from './dto/update-categoryact.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('categoryacts')
export class CategoryactController {
  constructor(private readonly categoryactService: CategoryactService) {}

  @Post()
  @Roles(8)
  create(@Body() createCategoryactDto: CreateCategoryactDto) {
    return this.categoryactService.create(createCategoryactDto);
  }

  @Get()
  @Roles(8)
  findAll() {
    return this.categoryactService.findAll();
  }

  @Get('selectcategoryact')
  selectCategoryact() {
    return this.categoryactService.selectCategoryact();
  }

  @Get(':id')
  @Roles(8)
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.categoryactService.findOne(id);
  }

  @Put('updatestatus/:id')
  @Roles(8)
  updateStatus(
    @Param('id', ParseIntPipe) id: number,
    @Query('actived') actived: string,
  ) {
    return this.categoryactService.updateStatus(id, actived);
  }

  @Put(':id')
  @Roles(8)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() updateCategoryactDto: UpdateCategoryactDto,
  ) {
    return this.categoryactService.update(id, updateCategoryactDto);
  }

  @Delete(':id')
  @Roles(8)
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.categoryactService.remove(id);
  }
}
