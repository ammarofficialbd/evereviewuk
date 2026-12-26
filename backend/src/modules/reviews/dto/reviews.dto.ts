import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class CreateBusinessReviewDto {
  @ApiProperty({ minimum: 1, maximum: 7, example: 6 })
  @IsInt()
  @Min(1)
  @Max(7)
  rating!: number;

  @ApiProperty({ example: 'Great service, clear communication, and transparent pricing.' })
  @IsString()
  @MinLength(10)
  @MaxLength(3000)
  comment!: string;
}
