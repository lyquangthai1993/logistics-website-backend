import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddHubTransitRouteEta1789200000000
  implements MigrationInterface
{
  name = 'AddHubTransitRouteEta1789200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "hub_transit_route_config" (
        "id" SERIAL NOT NULL,
        "originHubId" integer NOT NULL,
        "destinationHubId" integer NOT NULL,
        "transitDays" integer NOT NULL,
        "isActive" boolean NOT NULL DEFAULT true,
        "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "deletedAt" TIMESTAMP,
        CONSTRAINT "PK_hub_transit_route_config_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_hub_transit_route_config_hubs" UNIQUE ("originHubId", "destinationHubId"),
        CONSTRAINT "CK_hub_transit_route_config_transit_days" CHECK ("transitDays" >= 1),
        CONSTRAINT "CK_hub_transit_route_config_distinct_hubs" CHECK ("originHubId" <> "destinationHubId"),
        CONSTRAINT "FK_transit_route_origin_hub" FOREIGN KEY ("originHubId") REFERENCES "hub"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
        CONSTRAINT "FK_transit_route_destination_hub" FOREIGN KEY ("destinationHubId") REFERENCES "hub"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_hub_transit_route_config_originHubId" ON "hub_transit_route_config" ("originHubId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_hub_transit_route_config_destinationHubId" ON "hub_transit_route_config" ("destinationHubId")`,
    );
    await queryRunner.query(
      `ALTER TABLE "trip_stop" ADD "estimatedArrivalDate" date`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "trip_stop" DROP COLUMN "estimatedArrivalDate"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_hub_transit_route_config_destinationHubId"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_hub_transit_route_config_originHubId"`,
    );
    await queryRunner.query(`DROP TABLE "hub_transit_route_config"`);
  }
}
