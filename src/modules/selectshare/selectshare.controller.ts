import {
  Controller,
  Get,
  Post,
  Body,
  Put,
  Param,
  Delete,
  UseGuards,
  ParseIntPipe,
} from '@nestjs/common';
import { SelectshareService } from './selectshare.service';
import { CreateSelectshareDto } from './dto/create-selectshare.dto';
import { UpdateSelectshareDto } from './dto/update-selectshare.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('selectshares')
export class SelectshareController {
  constructor(private readonly selectshareService: SelectshareService) {}

  @Post()
  @Roles(1)
  create(@Body() createSelectshareDto: CreateSelectshareDto) {
    return this.selectshareService.create(createSelectshareDto);
  }

  @Get()
  @Roles(1)
  findAll() {
    return this.selectshareService.findAll();
  }

  @Get('selectshare')
  selectSelectshare() {
    return this.selectshareService.selectSelectshare();
  }

  @Get(':id')
  @Roles(1)
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.selectshareService.findOne(id);
  }

  @Put(':id')
  @Roles(1)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() updateSelectshareDto: UpdateSelectshareDto,
  ) {
    return this.selectshareService.update(id, updateSelectshareDto);
  }

  @Delete(':id')
  @Roles(1)
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.selectshareService.remove(id);
  }
}
