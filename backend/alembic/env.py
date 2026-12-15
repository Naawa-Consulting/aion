import os
import sys
from logging.config import fileConfig
from pathlib import Path

from sqlalchemy import engine_from_config
from sqlalchemy import pool

from alembic import context

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import settings  # noqa: E402
from app import models  # noqa: E402,F401 ensures all tables are registered on the metadata
from sqlmodel import SQLModel  # noqa: E402

# this is the Alembic Config object, which provides
# access to the values within the .ini file in use.
config = context.config

# Interpret the config file for Python logging.
# This line sets up loggers basically.
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

config.set_main_option("sqlalchemy.url", settings.database_url or "sqlite:///./data/app.db")

# B-001 — candado contra migrar producción desde una máquina de desarrollo. El 2026-08-05 un
# `alembic upgrade head` corrido en local contra la base compartida dejó a Render en crash-loop.
# Render define RENDER=true en sus contenedores (ahí sí debe migrar, lo hace el Dockerfile al
# arrancar); en cualquier otro lado hay que pedirlo explícitamente con AION_ALLOW_PROD_MIGRATION=1.
PROD_SUPABASE_PROJECT_REF = "fcdunubymbkszuizklxn"
if (
    PROD_SUPABASE_PROJECT_REF in (settings.database_url or "")
    and not os.environ.get("RENDER")
    and os.environ.get("AION_ALLOW_PROD_MIGRATION") != "1"
):
    sys.exit(
        "Abortado: AION_DATABASE_URL apunta a la base de PRODUCCIÓN "
        f"(proyecto Supabase {PROD_SUPABASE_PROJECT_REF}). En local usa el proyecto de desarrollo. "
        "Si de verdad quieres migrar producción desde aquí, vuelve a correr con "
        "AION_ALLOW_PROD_MIGRATION=1."
    )

target_metadata = SQLModel.metadata

# other values from the config, defined by the needs of env.py,
# can be acquired:
# my_important_option = config.get_main_option("my_important_option")
# ... etc.


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode.

    This configures the context with just a URL
    and not an Engine, though an Engine is acceptable
    here as well.  By skipping the Engine creation
    we don't even need a DBAPI to be available.

    Calls to context.execute() here emit the given string to the
    script output.

    """
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )

    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    """Run migrations in 'online' mode.

    In this scenario we need to create an Engine
    and associate a connection with the context.

    """
    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )

    with connectable.connect() as connection:
        context.configure(
            connection=connection, target_metadata=target_metadata
        )

        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
