CREATE TABLE "role_package_templates" (
	"package_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	CONSTRAINT "role_package_templates_package_id_template_id_pk" PRIMARY KEY("package_id","template_id")
);
--> statement-breakpoint
CREATE TABLE "role_packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(60) NOT NULL,
	"description" varchar(240),
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "role_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(60) NOT NULL,
	"description" varchar(240),
	"permissions" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tenant_initial_roles" (
	"tenant_id" integer NOT NULL,
	"template_id" uuid NOT NULL,
	CONSTRAINT "tenant_initial_roles_tenant_id_template_id_pk" PRIMARY KEY("tenant_id","template_id")
);
--> statement-breakpoint
ALTER TABLE "role_package_templates" ADD CONSTRAINT "role_package_templates_package_id_role_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."role_packages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_package_templates" ADD CONSTRAINT "role_package_templates_template_id_role_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."role_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_initial_roles" ADD CONSTRAINT "tenant_initial_roles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_initial_roles" ADD CONSTRAINT "tenant_initial_roles_template_id_role_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."role_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "role_package_templates_template_id_idx" ON "role_package_templates" USING btree ("template_id");--> statement-breakpoint
CREATE UNIQUE INDEX "role_packages_name_unique" ON "role_packages" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "role_packages_single_default" ON "role_packages" USING btree ("is_default") WHERE "role_packages"."is_default";--> statement-breakpoint
CREATE UNIQUE INDEX "role_templates_name_unique" ON "role_templates" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "tenant_initial_roles_template_id_idx" ON "tenant_initial_roles" USING btree ("template_id");