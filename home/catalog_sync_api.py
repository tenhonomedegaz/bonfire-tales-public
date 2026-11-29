"""Preview and apply the installed content fixture through the restricted API."""

from collections import Counter
import hashlib
import json
from pathlib import Path

from django.conf import settings
from django.core import serializers
from django.db import connection
from django.db.models import ForeignKey

from .content_maintenance import (
    GLOBAL_LOCK_KEY, _audit, _fresh_backup, _local_postgres, _protected_directory,
)
from .db_access import ApiProblem
from .deploy_sync import (
    CONTENT_MODELS, OFFICIAL_REPLACE_MODELS, SUBSTITUI, UPSERT_POR_SLUG,
    _m, estado_modelos, inspect_content_deletions, sincronizar_conteudo,
)


FIXTURE = Path(settings.BASE_DIR) / 'home' / 'fixtures' / 'conteudo.json'


def catalog_source_read_operation(payload, _api_key):
    """Export bounded catalog pages in fixture format, never operational tables."""
    if set(payload) - {'model', 'offset', 'limit', 'expected_version'}:
        raise ApiProblem(400, 'invalid_catalog_source', 'Consulta de catalogo invalida.')
    name = payload.get('model')
    offset, limit = payload.get('offset', 0), payload.get('limit', 50)
    if (not isinstance(name, str) or name not in CONTENT_MODELS
            or type(offset) is not int or not 0 <= offset <= 100000
            or type(limit) is not int or not 1 <= limit <= 100):
        raise ApiProblem(400, 'invalid_catalog_source', 'Modelo ou pagina nao permitidos.')
    queryset = _m(name).objects.order_by('pk')
    if name in OFFICIAL_REPLACE_MODELS:
        queryset = queryset.filter(comunidade=False, autor__isnull=True)
    version = hashlib.sha256(serializers.serialize('json', queryset).encode('utf-8')).hexdigest()
    if 'expected_version' in payload and payload['expected_version'] != version:
        raise ApiProblem(409, 'catalog_source_changed', 'Catalogo mudou; reinicie a consulta.')
    raw = serializers.serialize('json', queryset[offset:offset + limit])
    if len(raw.encode('utf-8')) > 2 * 1024 * 1024:
        raise ApiProblem(413, 'catalog_page_too_large', 'Reduza o limite da pagina.')
    total = queryset.count()
    return {'model': name, 'version': version, 'total': total, 'offset': offset,
            'rows': json.loads(raw),
            'next_offset': offset + limit if offset + limit < total else None}


def _package(raw=None):
    raw = FIXTURE.read_bytes() if raw is None else raw
    digest = hashlib.sha256(raw).hexdigest()
    rows = json.loads(raw)
    if not isinstance(rows, list):
        raise ValueError('Fixture instalado nao e uma lista.')
    allowed = {'home.' + name.lower() for name in CONTENT_MODELS}
    if any(not isinstance(row, dict) or row.get('model') not in allowed
           or not isinstance(row.get('fields'), dict) for row in rows):
        raise ValueError('Fixture contem modelo fora do catalogo.')
    return raw.decode('utf-8'), digest, rows


def _state():
    models = estado_modelos(CONTENT_MODELS)
    digest = hashlib.sha256(json.dumps(models, sort_keys=True,
                                     separators=(',', ':')).encode('utf-8')).hexdigest()
    return digest, models


def _diff(rows, *, preserve_existing=False):
    grouped = {}
    for row in rows:
        grouped.setdefault(row['model'], []).append(row)
    # Resolve incoming foreign keys to production PKs before comparing fields.
    # The merge itself performs this remap for slug-managed parent tables.
    pk_maps = {}
    for name in UPSERT_POR_SLUG:
        incoming = grouped.get('home.' + name.lower(), ())
        if not incoming:
            continue
        live = dict(_m(name).objects.values_list('slug', 'pk'))
        pk_maps[name] = {
            row['pk']: live[row['fields']['slug']]
            for row in incoming if row['fields'].get('slug') in live
        }
    result = {}
    unsafe = 0
    for name in CONTENT_MODELS:
        label = 'home.' + name.lower()
        incoming = grouped.get(label)
        if incoming is None:
            result[name] = {'status': 'preserved_missing_from_fixture'}
            continue
        model = _m(name)
        by_slug = name in UPSERT_POR_SLUG or name in OFFICIAL_REPLACE_MODELS
        if by_slug:
            keys = [row['fields'].get('slug') for row in incoming]
            if any(not isinstance(key, str) or not key for key in keys):
                raise ValueError('Slug ausente em ' + name)
            if name in OFFICIAL_REPLACE_MODELS:
                live = model.objects.filter(comunidade=False, autor__isnull=True)
            else:
                live = model.objects.all()
            current = set(live.values_list('slug', flat=True))
        else:
            keys = [row.get('pk') for row in incoming]
            if any(type(key) is not int for key in keys):
                raise ValueError('PK ausente em ' + name)
            current = set(model.objects.values_list(model._meta.pk.attname, flat=True))
            live = model.objects.all()
        if len(keys) != len(set(keys)):
            raise ValueError('Chave duplicada em ' + name)
        target = set(keys)
        existing = {
            (row['fields']['slug'] if by_slug else row['pk']): row['fields']
            for row in json.loads(serializers.serialize('json', live))
        }
        fields_changed = Counter()
        records_changed = 0
        foreign_keys = {
            field.name: pk_maps.get(field.related_model.__name__, {})
            for field in model._meta.fields if isinstance(field, ForeignKey)
        }
        for row, key in zip(incoming, keys):
            old = existing.get(key)
            if old is None:
                continue
            new = dict(row['fields'])
            for field_name, mapping in foreign_keys.items():
                if field_name in new:
                    new[field_name] = mapping.get(new[field_name], new[field_name])
            compared = set(new) if preserve_existing else set(old) | set(new)
            changed = [field for field in compared
                       if old.get(field) != new.get(field)]
            if changed:
                records_changed += 1
                fields_changed.update(changed)
        removed = len(current - target) if name in SUBSTITUI and not preserve_existing else 0
        unsafe += removed
        result[name] = {
            'current': len(current), 'incoming': len(target),
            'matched': len(current & target), 'new': len(target - current),
            'would_remove': removed,
            'production_only_preserved': len(current - target) if preserve_existing or name in UPSERT_POR_SLUG else 0,
            'changed_records': records_changed,
            'changed_fields': dict(sorted(fields_changed.items())),
        }
    tombstones = Counter(status for _name, _slug, status, _refs in inspect_content_deletions())
    unsafe += tombstones['would_delete']
    return result, dict(tombstones), unsafe


def _preview(raw=None, *, mode='upsert'):
    if mode not in ('replace', 'upsert'):
        raise ApiProblem(400, 'invalid_catalog_mode', 'Modo de catalogo invalido.')
    if not _local_postgres():
        raise ApiProblem(503, 'local_postgres_required', 'PostgreSQL local obrigatorio.')
    text, package_hash, rows = _package(raw)
    base_version, state = _state()
    diff, tombstones, unsafe = _diff(rows, preserve_existing=mode == 'upsert')
    return text, {
        'package_sha256': package_hash, 'base_version': base_version, 'mode': mode,
        'models': diff, 'tombstones': tombstones,
        'unsafe_deletions': unsafe,
        'backup_ready': _backup_ready(),
        'current_counts': {name: item['count'] for name, item in state.items()},
    }


def _backup_ready():
    from .content_maintenance import _backup_ready as ready
    return ready()


def catalog_sync_preview_operation(payload, _api_key):
    if (set(payload) - {'package_sha256', 'mode'} or
            ('package_sha256' in payload and
             not isinstance(payload['package_sha256'], str))):
        raise ApiProblem(400, 'invalid_catalog_preview', 'Previa de catalogo invalida.')
    try:
        _text, result = _preview(mode=payload.get('mode', 'upsert'))
    except (OSError, ValueError, TypeError, json.JSONDecodeError):
        raise ApiProblem(409, 'catalog_preflight_failed', 'Fixture ou catalogo invalido.') from None
    if payload.get('package_sha256', result['package_sha256']) != result['package_sha256']:
        raise ApiProblem(409, 'catalog_package_changed', 'O fixture instalado mudou.')
    return result


def catalog_sync_operation(payload, api_key):
    return _sync_operation(payload, api_key)


def catalog_upload_preview_operation(raw, *, mode='upsert'):
    try:
        _text, result = _preview(raw, mode=mode)
        return result
    except (OSError, ValueError, TypeError, json.JSONDecodeError):
        raise ApiProblem(409, 'catalog_preflight_failed', 'Fixture ou catalogo invalido.') from None


def catalog_upload_sync_operation(raw, payload, actor):
    return _sync_operation(payload, actor, raw)


_BESTIARY_PATCH_FIELDS = {
    15: frozenset({'tipo', 'tamanho', 'alinhamento', 'ca', 'pv',
                   'statblock_json', 'descricao_markdown'}),
    40: frozenset({'tamanho', 'ca', 'pv', 'statblock_json'}),
}


def _bestiary_patch_preview(payload):
    """Validate a two-record, in-place repair without touching other catalog rows."""
    if not _local_postgres():
        raise ApiProblem(503, 'local_postgres_required', 'PostgreSQL local obrigatorio.')
    rows = payload.get('rows')
    if (not isinstance(rows, list) or len(rows) != 2 or
            not all(isinstance(row, dict) and type(row.get('pk')) is int for row in rows) or
            {row['pk'] for row in rows} != set(_BESTIARY_PATCH_FIELDS)):
        raise ApiProblem(400, 'invalid_bestiary_patch', 'Apenas os PK 15 e 40 sao permitidos.')
    normalized = []
    model = _m('TbBestiario')
    changes = []
    for row in sorted(rows, key=lambda item: item['pk']):
        pk = row['pk']
        fields = row.get('fields')
        if (set(row) != {'pk', 'slug', 'fields'} or
                not isinstance(fields, dict) or
                set(fields) != _BESTIARY_PATCH_FIELDS[pk] or
                not isinstance(row['slug'], str)):
            raise ApiProblem(400, 'invalid_bestiary_patch', 'Campos do pacote invalidos.')
        current = model.objects.filter(pk=pk, comunidade=False, autor__isnull=True).first()
        if current is None or current.slug != row['slug']:
            raise ApiProblem(409, 'bestiary_base_changed', 'PK, slug ou titularidade divergente.')
        for name, value in fields.items():
            setattr(current, name, value)
        try:
            current.full_clean()
        except Exception:
            raise ApiProblem(400, 'invalid_bestiary_patch', 'Campos invalidos para a criatura.') from None
        old = model.objects.get(pk=pk)
        changed = sorted(name for name, value in fields.items() if getattr(old, name) != value)
        changes.append({'pk': pk, 'slug': row['slug'], 'changed_fields': changed})
        normalized.append({'pk': pk, 'slug': row['slug'], 'fields': fields})
    digest = hashlib.sha256(json.dumps(normalized, sort_keys=True, ensure_ascii=False,
                                       separators=(',', ':')).encode('utf-8')).hexdigest()
    base_version, _models = _state()
    return {'package_sha256': digest, 'base_version': base_version,
            'changes': changes, 'backup_ready': _backup_ready(),
            'changed_records': sum(bool(item['changed_fields']) for item in changes),
            'new': 0, 'removed': 0}


def bestiary_patch_preview_operation(payload, _api_key):
    if set(payload) != {'rows'}:
        raise ApiProblem(400, 'invalid_bestiary_patch', 'Informe apenas rows.')
    return _bestiary_patch_preview(payload)


def bestiary_patch_operation(payload, api_key):
    if set(payload) != {'rows', 'base_version', 'package_sha256'}:
        raise ApiProblem(400, 'invalid_bestiary_patch', 'Pacote e versao base obrigatorios.')
    with connection.cursor() as cursor:
        cursor.execute('SELECT pg_advisory_xact_lock(%s)', [GLOBAL_LOCK_KEY])
    preview = _bestiary_patch_preview({'rows': payload['rows']})
    if payload['base_version'] != preview['base_version']:
        raise ApiProblem(409, 'catalog_state_changed', 'Catalogo mudou desde a previa.')
    if payload['package_sha256'] != preview['package_sha256']:
        raise ApiProblem(409, 'catalog_package_changed', 'Pacote mudou desde a previa.')
    if not preview['backup_ready']:
        raise ApiProblem(409, 'catalog_backup_unavailable', 'Backup PostgreSQL indisponivel.')
    try:
        folder = _protected_directory()
        backup = _fresh_backup(folder, 'bestiary-' + preview['package_sha256'][:12])
        model = _m('TbBestiario')
        for row in payload['rows']:
            updated = model.objects.filter(pk=row['pk'], slug=row['slug'],
                                           comunidade=False, autor__isnull=True).update(**row['fields'])
            if updated != 1:
                raise RuntimeError('PK ou titularidade mudou durante a aplicacao.')
        for row in payload['rows']:
            current = model.objects.get(pk=row['pk'])
            if any(getattr(current, name) != value for name, value in row['fields'].items()):
                raise RuntimeError('Conteudo aplicado diverge do pacote.')
        after_version, _models = _state()
        return {'package_sha256': preview['package_sha256'],
                'before_version': preview['base_version'], 'after_version': after_version,
                'backup_file': backup.name, 'updated': preview['changed_records'],
                'inserted': 0, 'removed': 0}
    except (OSError, ValueError, RuntimeError):
        raise ApiProblem(409, 'bestiary_patch_failed', 'Backup ou reparo falhou.') from None


def _sync_operation(payload, api_key, raw=None):
    if (set(payload) - {'base_version', 'package_sha256', 'mode'} or
            not {'base_version', 'package_sha256'} <= set(payload) or
            not all(isinstance(payload[k], str) and payload[k]
                    for k in ('base_version', 'package_sha256'))):
        raise ApiProblem(400, 'invalid_catalog_sync', 'Versao base e hash do pacote obrigatorios.')
    if not _local_postgres():
        raise ApiProblem(503, 'local_postgres_required', 'PostgreSQL local obrigatorio.')
    with connection.cursor() as cursor:
        cursor.execute('SELECT pg_advisory_xact_lock(%s)', [GLOBAL_LOCK_KEY])
    try:
        mode = payload.get('mode', 'upsert')
        text, preview = _preview(raw, mode=mode)
        if payload['package_sha256'] != preview['package_sha256']:
            raise ApiProblem(409, 'catalog_package_changed', 'O pacote de conteudo mudou.')
        if payload['base_version'] != preview['base_version']:
            raise ApiProblem(409, 'catalog_state_changed', 'O catalogo mudou desde a previa.')
        if preview['unsafe_deletions']:
            raise ApiProblem(409, 'catalog_deletions_pending',
                             'A previa encontrou exclusoes que exigem decisao separada.')
        folder = _protected_directory()
        backup = _fresh_backup(folder, 'catalog-' + preview['package_sha256'][:12])
        _audit(folder, 'catalog_backup', preview['package_sha256'], str(api_key.pk),
               backup_file=backup.name)
        report = (sincronizar_conteudo(text, preserve_existing=True) if mode == 'upsert'
                  else sincronizar_conteudo(text))
        _diff_after, _tombstones_after, unsafe_after = _diff(
            json.loads(text), preserve_existing=mode == 'upsert')
        if unsafe_after or any(item.get('new', 0) or item.get('changed_records', 0)
                               for item in _diff_after.values()):
            raise RuntimeError('Merge deixou registros esperados ausentes ou divergentes.')
        after, _state_models = _state()
        # The API's DbAccessAudit row is committed with the merge; a file log here
        # could falsely claim success if the surrounding transaction rolls back.
        return {
            'package_sha256': preview['package_sha256'],
            'mode': mode,
            'before_version': preview['base_version'], 'after_version': after,
            'backup_file': backup.name,
            'updated': sum(item[1] for item in report['pass1']),
            'inserted': sum(item[2] for item in report['pass1']),
            'replaced': 0 if mode == 'upsert' else sum(item[1] for item in report['pass2']),
            'upserted_rows': report.get('upserted_rows', 0),
            'memory_preserved': report['mem_ok'],
            'production_content_preserved': report['prod_preservada_ok'],
            'community_preserved': report['comunidade_ok'],
        }
    except ApiProblem:
        raise
    except (OSError, ValueError, TypeError, RuntimeError, json.JSONDecodeError):
        raise ApiProblem(409, 'catalog_sync_failed', 'Preflight, backup ou merge falhou.') from None
