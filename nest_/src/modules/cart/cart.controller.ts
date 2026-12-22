import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
} from '@nestjs/common';
import { CartService } from './cart.service';
import { AddToCartDto, UpdateCartItemDto, RecoverCartDto } from './dto/cart.dto';

@Controller('cart')
export class CartController {
  constructor(private readonly cartService: CartService) {}

  @Get()
  async getCart(@Body('userId') bodyUserId: string, @Query('userId') queryUserId: string) {
    const userId = bodyUserId || queryUserId;
    return this.cartService.getCart(userId);
  }

  @Post('items')
  async addItem(
    @Body('userId') userId: string,
    @Body() addToCartDto: AddToCartDto,
  ) {
    return this.cartService.addItem(userId, addToCartDto);
  }

  @Post('recover')
  async recoverCart(@Body() recoverDto: RecoverCartDto) {
    return this.cartService.recoverCart(recoverDto.token, recoverDto.userId);
  }

  @Post('merge')
  async mergeCart(
    @Body('guestSessionId') guestSessionId: string,
    @Body('userId') userId: string,
  ) {
    return this.cartService.mergeCart(guestSessionId, userId);
  }

  @Patch('items/:id')
  async updateItem(
    @Body('userId') bodyUserId: string,
    @Query('userId') queryUserId: string,
    @Param('id') itemId: string,
    @Body() updateCartItemDto: UpdateCartItemDto,
  ) {
    const userId = bodyUserId || queryUserId;
    return this.cartService.updateItem(userId, itemId, updateCartItemDto);
  }

  @Delete('items/:id')
  async removeItem(
    @Body('userId') bodyUserId: string,
    @Query('userId') queryUserId: string,
    @Param('id') itemId: string,
  ) {
    const userId = bodyUserId || queryUserId;
    return this.cartService.removeItem(userId, itemId);
  }

  @Delete()
  async clearCart(@Body('userId') userId: string) {
    return this.cartService.clearCart(userId);
  }
}


