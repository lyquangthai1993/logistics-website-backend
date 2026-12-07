import { Injectable } from '@nestjs/common';

import { NullableType } from '../../../../../utils/types/nullable.type';
import { FilterUserDto, SortUserDto } from '../../../../dto/query-user.dto';
import { User } from '../../../../domain/user';
import { UserRepository } from '../../user.repository';
import { UserSchemaClass } from '../entities/user.schema';
import { InjectModel } from '@nestjs/mongoose';
import { QueryFilter, Model } from 'mongoose';
import { UserMapper } from '../mappers/user.mapper';
import { IPaginationOptions } from '../../../../../utils/types/pagination-options';

@Injectable()
export class UsersDocumentRepository implements UserRepository {
  constructor(
    @InjectModel(UserSchemaClass.name)
    private readonly usersModel: Model<UserSchemaClass>,
  ) {}

  async create(data: User): Promise<User> {
    const persistenceModel = UserMapper.toPersistence(data);
    const createdUser = new this.usersModel(persistenceModel);
    const userObject = await createdUser.save();
    return UserMapper.toDomain(userObject);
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
    const where: QueryFilter<UserSchemaClass> = {};
    if (filterOptions?.roles?.length) {
      where['role._id'] = {
        $in: filterOptions.roles.map((role) => role.id.toString()),
      };
    }

    const sortFields: Record<string, string> = {
      id: '_id',
      username: 'username',
      email: 'email',
      firstName: 'firstName',
      lastName: 'lastName',
      createdAt: 'createdAt',
      updatedAt: 'updatedAt',
      name: '__displayName',
      status: 'status.name',
    };
    const sort: Record<string, 1 | -1> = {};
    for (const option of sortOptions ?? []) {
      const field = sortFields[option.orderBy];
      if (field) sort[field] = option.order.toUpperCase() === 'DESC' ? -1 : 1;
    }

    const userObjects = await this.usersModel.aggregate([
      { $match: where },
      {
        $addFields: {
          __displayName: {
            $ifNull: [
              {
                $cond: [
                  {
                    $ne: [
                      {
                        $trim: {
                          input: {
                            $concat: [
                              { $ifNull: ['$firstName', ''] },
                              ' ',
                              { $ifNull: ['$lastName', ''] },
                            ],
                          },
                        },
                      },
                      '',
                    ],
                  },
                  {
                    $trim: {
                      input: {
                        $concat: [
                          { $ifNull: ['$firstName', ''] },
                          ' ',
                          { $ifNull: ['$lastName', ''] },
                        ],
                      },
                    },
                  },
                  { $ifNull: ['$username', { $ifNull: ['$email', ''] }] },
                ],
              },
              '',
            ],
          },
        },
      },
      ...(Object.keys(sort).length ? [{ $sort: sort }] : []),
      { $skip: (paginationOptions.page - 1) * paginationOptions.limit },
      { $limit: paginationOptions.limit },
    ]);

    return userObjects.map((userObject) => UserMapper.toDomain(userObject));
  }

  async findById(id: User['id']): Promise<NullableType<User>> {
    const userObject = await this.usersModel.findById(id);
    return userObject ? UserMapper.toDomain(userObject) : null;
  }

  async findByIds(ids: User['id'][]): Promise<User[]> {
    const userObjects = await this.usersModel.find({
      _id: { $in: ids.map((id) => id.toString()) },
    });
    return userObjects.map((userObject) => UserMapper.toDomain(userObject));
  }

  async findByEmail(email: User['email']): Promise<NullableType<User>> {
    if (!email) return null;

    const userObject = await this.usersModel.findOne({ email });
    return userObject ? UserMapper.toDomain(userObject) : null;
  }

  async findByUsername(
    username: User['username'],
  ): Promise<NullableType<User>> {
    if (!username) return null;

    const userObject = await this.usersModel.findOne({ username });
    return userObject ? UserMapper.toDomain(userObject) : null;
  }

  async findByEmailOrUsername(identifier: string): Promise<NullableType<User>> {
    if (!identifier) return null;

    const userObject = await this.usersModel.findOne({
      $or: [{ email: identifier }, { username: identifier }],
    });
    return userObject ? UserMapper.toDomain(userObject) : null;
  }

  async findBySocialIdAndProvider({
    socialId,
    provider,
  }: {
    socialId: User['socialId'];
    provider: User['provider'];
  }): Promise<NullableType<User>> {
    if (!socialId || !provider) return null;

    const userObject = await this.usersModel.findOne({
      socialId,
      provider,
    });

    return userObject ? UserMapper.toDomain(userObject) : null;
  }

  async update(id: User['id'], payload: Partial<User>): Promise<User | null> {
    const clonedPayload = { ...payload };
    delete clonedPayload.id;

    const filter = { _id: id.toString() };
    const user = await this.usersModel.findOne(filter);

    if (!user) {
      return null;
    }

    const userObject = await this.usersModel.findOneAndUpdate(
      filter,
      UserMapper.toPersistence({
        ...UserMapper.toDomain(user),
        ...clonedPayload,
      }),
      { new: true },
    );

    return userObject ? UserMapper.toDomain(userObject) : null;
  }

  async remove(id: User['id']): Promise<void> {
    await this.usersModel.deleteOne({
      _id: id.toString(),
    });
  }

  restore(_id: User['id']): Promise<void> {
    void _id;
    return Promise.resolve();
  }

  async findByEmailWithDeleted(
    email: User['email'],
  ): Promise<NullableType<User>> {
    return this.findByEmail(email);
  }

  async findByUsernameWithDeleted(
    username: User['username'],
  ): Promise<NullableType<User>> {
    return this.findByUsername(username);
  }
}
