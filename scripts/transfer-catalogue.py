"""Add one prepared campaign catalogue to an existing, stopped studio."""
import argparse
import json
import os
from pathlib import Path
import sqlite3

SCHEMA = 47
TABLES = (
    "campaigns", "campaign_rules", "campaign_blueprints", "items", "blueprint_items",
    "blueprint_item_cards", "item_equipment", "class_profiles", "blueprint_class_sources",
    "blueprint_specialization_sources", "campaign_media", "item_artwork", "npcs", "npc_import_sources", "enemy_import_sources", "enemy_portraits", "encounter_import_sources",
)


def protected_file(path):
    if not path.is_absolute() or path.is_symlink() or not path.is_file():
        raise ValueError("Eine absolute reguläre SQLite-Datei angeben.")
    path = path.resolve(strict=True)
    metadata = path.stat()
    if metadata.st_uid != os.getuid() or metadata.st_mode & 0o077:
        raise ValueError("SQLite-Dateien müssen dem lokalen Nutzer gehören und privat sein.")
    return path


def verify(db, schema="main"):
    if db.execute(f"PRAGMA {schema}.user_version").fetchone() != (SCHEMA,):
        raise ValueError("Quell- und Zielstand müssen dieselbe unterstützte Schemaversion verwenden.")
    if db.execute(f"PRAGMA {schema}.integrity_check").fetchone() != ("ok",):
        raise ValueError("SQLite-Integritätsprüfung fehlgeschlagen.")
    if db.execute(f"PRAGMA {schema}.foreign_key_check").fetchone() is not None:
        raise ValueError("SQLite-Referenzprüfung fehlgeschlagen.")


def check_global_keys(db, table, selector, campaign):
    for index in db.execute(f"PRAGMA main.index_list({table})").fetchall():
        if not index[2]:
            continue
        key_columns = db.execute(
            "SELECT name,coll FROM pragma_index_xinfo(?) WHERE key=1", (index[1],)
        ).fetchall()
        if index[4] or any(name is None or coll != "BINARY" for name, coll in key_columns):
            raise ValueError("Nicht unterstützter eindeutiger Index im Katalogschema.")
        if any(name == selector for name, _ in key_columns):
            continue
        columns = [name.replace('"', '""') for name, _ in key_columns]
        matches = " AND ".join(f'target."{name}"=incoming."{name}"' for name in columns)
        if db.execute(
            f"SELECT 1 FROM source.{table} AS incoming JOIN main.{table} AS target ON {matches} "
            f"WHERE incoming.{selector}=? LIMIT 1", (campaign,)
        ).fetchone():
            raise ValueError("Ein globaler Katalogschlüssel ist bereits vergeben.")


def reference_party_size(value, allows_base=False):
    if allows_base and value is None:
        return None
    if type(value) is not int or not 1 <= value <= 12:
        raise ValueError("Ungültige Gruppengröße in einer Quellreferenz.")
    return value


def verify_encounter_links(db, schema, campaign):
    try:
        roster = {
            source_id: {reference_party_size(variant["partySize"], True) for variant in json.loads(content)["variants"]}
            for source_id, content in db.execute(
                f"SELECT source_id,content FROM {schema}.enemy_import_sources WHERE campaign=?", (campaign,)
            )
        }
        for content, in db.execute(
            f"SELECT content FROM {schema}.encounter_import_sources WHERE campaign=?", (campaign,)
        ):
            for variant in json.loads(content)["variants"]:
                size = reference_party_size(variant["partySize"])
                for opponent in variant["roster"]:
                    sizes = roster.get(opponent["enemyId"], set())
                    if size not in sizes and None not in sizes:
                        raise ValueError("Eine Begegnung verweist auf eine fehlende Gegnervariante.")
    except (TypeError, KeyError) as error:
        raise ValueError("Ungültige Quellstruktur einer Begegnungsvorlage.") from error


def add_catalogue(db, source, campaign, apply):
    db.execute("PRAGMA trusted_schema=OFF")
    db.execute("PRAGMA foreign_keys=ON")
    db.execute("ATTACH DATABASE ? AS source", (source.as_uri() + "?mode=ro",))
    verify(db)
    verify(db, "source")
    ids = db.execute("SELECT id FROM source.campaigns WHERE ? IS NULL OR id=?", (campaign, campaign)).fetchall()
    if len(ids) != 1:
        raise ValueError("Die Quellkampagne muss eindeutig ausgewählt sein.")
    campaign, = ids[0]
    db.execute("BEGIN IMMEDIATE" if apply else "BEGIN")
    try:
        if db.execute("SELECT 1 FROM main.campaigns WHERE id=?", (campaign,)).fetchone():
            raise ValueError("Diese Kampagne ist bereits vorhanden. Der Zielstand bleibt erhalten.")
        verify_encounter_links(db, 'source', campaign)
        if db.execute("SELECT 1 FROM source.talent_import_sources WHERE campaign=? LIMIT 1", (campaign,)).fetchone():
            raise ValueError("Kampagnen mit Talenten bitte über einen Studio-Stand oder den Talentstapel übernehmen.")
        if db.execute("SELECT 1 FROM source.scene_loot_sources WHERE campaign=? LIMIT 1", (campaign,)).fetchone():
            raise ValueError("Kampagnen mit Szenenfunden bitte über einen Studio-Stand oder den Fundstapel übernehmen.")
        if db.execute("SELECT 1 FROM source.story_import_sources WHERE campaign=? LIMIT 1", (campaign,)).fetchone():
            raise ValueError("Kampagnen mit Kapiteln bitte über einen Studio-Stand oder den Kapitelstapel übernehmen.")
        if db.execute("SELECT 1 FROM source.scene_import_sources WHERE campaign=? LIMIT 1", (campaign,)).fetchone():
            raise ValueError("Kampagnen mit Szenen bitte über einen Studio-Stand oder den Szenenstapel übernehmen.")
        if db.execute("SELECT 1 FROM source.merchant_import_sources WHERE campaign=? LIMIT 1", (campaign,)).fetchone():
            raise ValueError("Kampagnen mit Händlern bitte über einen Studio-Stand oder den Händlerstapel übernehmen.")
        counts = {}
        for table in TABLES:
            source_columns = db.execute(f"PRAGMA source.table_info({table})").fetchall()
            target_columns = db.execute(f"PRAGMA main.table_info({table})").fetchall()
            if not source_columns or source_columns != target_columns:
                raise ValueError("Die Katalogtabellen stimmen nicht überein.")
            campaign_column = "id" if table == "campaigns" else "campaign"
            check_global_keys(db, table, campaign_column, campaign)
            rows = f"SELECT * FROM source.{table} WHERE {campaign_column}=?"
            counts[table] = db.execute(f"SELECT count(*) FROM source.{table} WHERE {campaign_column}=?", (campaign,)).fetchone()[0]
            if apply:
                db.execute(f"INSERT INTO main.{table} {rows}", (campaign,))
        if apply:
            verify_encounter_links(db, "main", campaign)
            if db.execute("PRAGMA main.foreign_key_check").fetchone() is not None:
                raise ValueError("Übernahme enthält ungültige Verweise.")
            db.execute("COMMIT")
        return counts
    finally:
        if db.in_transaction:
            db.execute("ROLLBACK")


def transfer(source, target, campaign, backup=None):
    source, target = protected_file(source), protected_file(target)
    if source.samefile(target):
        raise ValueError("Quelle und Ziel müssen unterschiedliche Datenbanken sein.")
    if backup is None:
        with sqlite3.connect(target.as_uri() + "?mode=ro", uri=True) as db:
            return add_catalogue(db, source, campaign, False)
    if not backup.is_absolute() or backup.is_symlink() or not backup.parent.is_dir():
        raise ValueError("Einen absoluten neuen Pfad für die private Sicherung angeben.")
    parent = backup.parent.resolve(strict=True)
    if parent.stat().st_uid != os.getuid() or parent.stat().st_mode & 0o077:
        raise ValueError("Sicherungsordner ist nicht privat.")
    backup = parent / backup.name
    if any(parent.samefile(path.parent) for path in (source, target)):
        raise ValueError("Die Sicherung muss in einem separaten privaten Ordner liegen.")
    if backup.exists():
        raise ValueError("Die Sicherungsdatei existiert bereits.")
    lock = target.with_name("studio-running")
    descriptor = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    try:
        os.write(descriptor, str(os.getpid()).encode())
        with sqlite3.connect(target.as_uri() + "?mode=rw", uri=True) as db:
            with os.fdopen(os.open(backup, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb"):
                pass
            with sqlite3.connect(backup) as copy:
                db.backup(copy)
                verify(copy)
            return add_catalogue(db, source, campaign, True)
    finally:
        os.close(descriptor)
        lock.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("target", type=Path)
    parser.add_argument("--campaign-id")
    parser.add_argument("--apply-with-backup", type=Path)
    args = parser.parse_args()
    try:
        counts = transfer(args.source, args.target, args.campaign_id, args.apply_with_backup)
    except (ValueError, sqlite3.Error, OSError):
        parser.exit(1, "Überführung abgebrochen. Quelle, Ziel, Schemas, Konflikte und Studio-Startlock prüfen.\n")
    print(json.dumps({"applied": args.apply_with_backup is not None, "rows": counts}))


if __name__ == "__main__":
    main()
