import { ConflictException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { Repository, In } from 'typeorm';
import { UserEntity } from '../entities/user.entity';
import { NullableType } from '../../../../../utils/types/nullable.type';
import { FilterUserDto, SortUserDto } from '../../../../dto/query-user.dto';
import { User } from '../../../../domain/user';
import { UserRepository } from '../../user.repository';
import { UserMapper } from '../mappers/user.mapper';
import { IPaginationOptions } from '../../../../../utils/types/pagination-options';

@Injectable()
export class UsersRelationalRepository implements UserRepository {
  constructor(
    @InjectRepository(UserEntity)
    private readonly usersRepository: Repository<UserEntity>,
  ) {}

  async create(data: User): Promise<User> {
    const persistenceModel = UserMapper.toPersistence(data);
    try {
      const newEntity = await this.usersRepository.save(
        this.usersRepository.create(persistenceModel),
      );
      const reloaded = await this.findById(newEntity.id);
      return reloaded ?? UserMapper.toDomain(newEntity);
    } catch (error: any) {
      if (error?.code === '23505') {
        throw new ConflictException(
          'Email hoặc Tên đăng nhập này đã được sử dụng trên hệ thống. Vui lòng kiểm tra lại.',
        );
      }
      throw error;
    }
  }

  async findManyWithPagination({
    filterOptions,
    sortOptions,
    paginationOptions,
  }: {
    filterOptions?: FilterUserDto | null;
    sortOptions?: SortUserDto[] | null;
    paginationOptions: IPaginationOptions;
  }): Promise<User[]> {
    const query = this.usersRepository
      .createQueryBuilder('user')
      .leftJoinAndSelect('user.photo', 'photo')
      .leftJoinAndSelect('user.role', 'role')
      .leftJoinAndSelect('user.status', 'status')
      .leftJoinAndSelect('user.hub', 'hub');

    if (filterOptions?.roles?.length) {
      query.andWhere('role.id IN (:...roleIds)', {
        roleIds: filterOptions.roles.map((role) => Number(role.id)),
      });
    }

    const sortExpressions: Record<string, string> = {
      id: 'user.id',
      username: 'user.username',
      email: 'user.email',
      firstName: 'user.firstName',
      lastName: 'user.lastName',
      createdAt: 'user.createdAt',
      updatedAt: 'user.updatedAt',
      name: `COALESCE(NULLIF(TRIM(CONCAT(user.firstName, ' ', user.lastName)), ''), user.username, user.email, '')`,
      status: 'status.name',
    };

    for (const sort of sortOptions ?? []) {
      const expression = sortExpressions[sort.orderBy];
      if (expression) {
        query.addOrderBy(expression, sort.order.toUpperCase() === 'DESC' ? 'DESC' : 'ASC');
      }
    }

    const entities = await query
      .skip((paginationOptions.page - 1) * paginationOptions.limit)
      .take(paginationOptions.limit)
      .getMany();

    return entities.map((user) => UserMapper.toDomain(user));
  }

  async findById(id: User['id']): Promise<NullableType<User>> {
    const entity = await this.usersRepository.findOne({
      where: { id: Number(id) },
    });

    return entity ? UserMapper.toDomain(entity) : null;
  }

  async findByIds(ids: User['id'][]): Promise<User[]> {
    const entities = await this.usersRepository.find({
      where: { id: In(ids) },
    });

    return entities.map((user) => UserMapper.toDomain(user));
  }

  async findByEmail(email: User['email']): Promise<NullableType<User>> {
    if (!email) return null;

    const entity = await this.usersRepository.findOne({
      where: { email },
    });

    return entity ? UserMapper.toDomain(entity) : null;
  }

  async findByUsername(
    username: User['username'],
  ): Promise<NullableType<User>> {
    if (!username) return null;

    const entity = await this.usersRepository.findOne({
      where: { username },
    });

    return entity ? UserMapper.toDomain(entity) : null;
  }

  async findByEmailOrUsername(identifier: string): Promise<NullableType<User>> {
    if (!identifier) return null;

    const entity = await this.usersRepository.findOne({
      where: [{ email: identifier }, { username: identifier }],
    });

    return entity ? UserMapper.toDomain(entity) : null;
  }

  async findBySocialIdAndProvider({
    socialId,
    provider,
  }: {
    socialId: User['socialId'];
    provider: User['provider'];
  }): Promise<NullableType<User>> {
    if (!socialId || !provider) return null;

    const entity = await this.usersRepository.findOne({
      where: { socialId, provider },
    });

    return entity ? UserMapper.toDomain(entity) : null;
  }

  async update(id: User['id'], payload: Partial<User>): Promise<User> {
    const entity = await this.usersRepository.findOne({
      where: { id: Number(id) },
    });

    if (!entity) {
      throw new Error('User not found');
    }

    const cleanedPayload: Partial<User> = {};
    for (const [key, value] of Object.entries(payload)) {
      if (value !== undefined) {
        (cleanedPayload as any)[key] = value;
      }
    }

    const existingDomain = UserMapper.toDomain(entity);
    const mergedDomain = {
      ...existingDomain,
      ...cleanedPayload,
    };

    const persistenceEntity = UserMapper.toPersistence(mergedDomain);

    const updatedEntity = await this.usersRepository.save(
      this.usersRepository.create(persistenceEntity),
    );

    const reloaded = await this.findById(id);
    return (reloaded ?? UserMapper.toDomain(updatedEntity)) as User;
  }

  async remove(id: User['id']): Promise<void> {
    await this.usersRepository.softDelete(id);
  }

  async restore(id: User['id']): Promise<void> {
    await this.usersRepository.restore(id);
  }

  async findByEmailWithDeleted(
    email: User['email'],
  ): Promise<NullableType<User>> {
    if (!email) return null;
    const entity = await this.usersRepository.findOne({
      where: { email },
      withDeleted: true,
    });
    return entity ? UserMapper.toDomain(entity) : null;
  }

  async findByUsernameWithDeleted(
    username: User['username'],
  ): Promise<NullableType<User>> {
    if (!username) return null;
    const entity = await this.usersRepository.findOne({
      where: { username },
      withDeleted: true,
    });
    return entity ? UserMapper.toDomain(entity) : null;
  }
}
