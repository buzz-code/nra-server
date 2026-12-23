import { BeforeInsert, BeforeUpdate, Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";
import * as bcrypt from 'bcrypt';
import { IsOptional } from "class-validator";
import { CrudValidationGroups } from "@dataui/crud";
import { IsNotEmpty, MaxLength } from "@shared/utils/validation/class-validator-he";
import { StringType } from "@shared/utils/entity/class-transformer";
import { CreatedAtColumn, UpdatedAtColumn, TinyIntColumn } from "@shared/utils/entity/column-types.util";

@Entity("users")
export abstract class User {
  @PrimaryGeneratedColumn({ type: "int", name: "id" })
  id: number;

  @IsOptional({ groups: [CrudValidationGroups.UPDATE] })
  @StringType
  @MaxLength(500, {})
  @IsNotEmpty({ groups: [CrudValidationGroups.CREATE] })
  @Column("varchar", { name: "name", length: 500 })
  name: string;

  @IsOptional({ always: true })
  @StringType
  @MaxLength(500, {})
  @Column("varchar", { name: "email", nullable: true, length: 500 })
  email: string | null;

  @BeforeInsert()
  @BeforeUpdate()
  async hashPassword() {
    if (this.password) {
      this.password = await bcrypt.hash(this.password, 10);
    }
  }
  @Column("varchar", { name: "password", nullable: true, length: 500 })
  password: string | null;

  @IsOptional({ always: true })
  @StringType
  @MaxLength(11, {})
  @Index("user_phone_number_idx")
  @Column("varchar", { name: "phone_number", nullable: true, length: 11 })
  phoneNumber: string | null;

  @TinyIntColumn({ name: "active", nullable: true })
  active: number | null;

  @CreatedAtColumn()
  createdAt: Date;

  @UpdatedAtColumn()
  updatedAt: Date;

  @Column({ nullable: true })
  effective_id: number;

  @Column("simple-json", { nullable: true })
  permissions: any;

  @Column("simple-json", { nullable: true })
  additionalData: any;

  @Column("simple-json", { nullable: true })
  userInfo: any;

  // Last day of access (YYYY-MM-DD): from the day after it the user is read-only. Empty = no limit.
  @IsOptional({ always: true })
  @Column("date", { nullable: true })
  accessEndDate: string | null;

  // Shown instead of the default access notice; {תאריך} is replaced by accessEndDate.
  @IsOptional({ always: true })
  @StringType
  @MaxLength(1000, {})
  @Column("varchar", { nullable: true, length: 1000 })
  accessMessage: string | null;

  // Not used by the access rule
  @Column({ default: false })
  isPaid: boolean;

  @IsOptional({ always: true })
  @StringType
  @MaxLength(255, {})
  @Column({ nullable: true })
  paymentMethod: string;

  @IsOptional({ always: true })
  @StringType
  @MaxLength(255, {})
  @Column({ nullable: true })
  mailAddressAlias: string;

  @IsOptional({ always: true })
  @StringType
  @MaxLength(255, {})
  @Column({ nullable: true })
  mailAddressTitle: string;

  @Column({ nullable: true })
  @IsOptional({ always: true })
  paymentTrackId: number;

  @Column({ nullable: true })
  @IsOptional({ always: true })
  bccAddress: string;
}
