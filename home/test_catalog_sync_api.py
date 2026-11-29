import sys
ISOLATED = __name__ == '__main__' and '--isolated' in sys.argv
if ISOLATED:
    from django.conf import settings
    from pathlib import Path
    settings.configure(
        SECRET_KEY='isolated-catalog-sync-tests', USE_TZ=True,
        INSTALLED_APPS=['django.contrib.auth', 'django.contrib.contenttypes', 'home'],
        DATABASES={'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': ':memory:'}},
        ROOT_URLCONF=__name__, ALLOWED_HOSTS=['testserver'], MIDDLEWARE=[],
        DEFAULT_AUTO_FIELD='django.db.models.AutoField',
        PASSWORD_HASHERS=['django.contrib.auth.hashers.MD5PasswordHasher'],
        BASE_DIR=Path(__file__).resolve().parent.parent,
    )
    import django
    django.setup()

import hashlib
import json
from pathlib import Path
from unittest.mock import patch

from django.core import serializers
from django.test import TestCase
from django.urls import reverse

from home.db_access_models import DbAccessAudit, ManagedApiKey
from home.catalog_sync_api import (
    catalog_upload_preview_operation, catalog_upload_sync_operation,
)
from home.db_access import ApiProblem
from home.models import TbRegra, TbOpcaojogo, TbBestiario, TbPersonagem, TbClasse, TbClassehabilidade

if ISOLATED:
    from django.urls import path
    from home.db_access_api import db_collection, db_operation
    urlpatterns = [path('api/db/v1/operations/<slug:handler_name>/', db_operation, name='db_access_operation'),
                   path('api/db/v1/<str:model_name>/', db_collection)]


class CatalogSyncApiTests(TestCase):
    def setUp(self):
        # Seed migrations include a core rule; isolate this one-model fixture.
        TbRegra.objects.all().delete()
        secret = ManagedApiKey.new_secret()
        self.key = ManagedApiKey.objects.create(
            name='catalog-qa', prefix=secret[:16],
            secret_hash=ManagedApiKey.digest(secret), scopes=['read', 'publish'])
        self.secret = secret
        incoming = TbRegra(id_regra=7, slug='regra-catalogo', nome='Versao nova',
                           categoria='core')
        self.fixture = serializers.serialize('json', [incoming])
        self.package_hash = hashlib.sha256(self.fixture.encode()).hexdigest()

    def post(self, operation, payload, key):
        return self.client.post(
            reverse('db_access_operation', args=[operation]),
            data=json.dumps(payload), content_type='application/json', secure=True,
            HTTP_AUTHORIZATION='Bearer ' + self.secret,
            HTTP_IDEMPOTENCY_KEY=key,
        )

    def test_preview_is_read_only_and_requires_exact_installed_package_hash(self):
        with patch('home.catalog_sync_api._local_postgres', return_value=True), \
                patch('home.catalog_sync_api._package', return_value=(
                    self.fixture, self.package_hash, json.loads(self.fixture))):
            wrong = self.post('catalog-sync-preview', {'package_sha256': '0' * 64}, 'wrong')
            self.assertEqual(wrong.status_code, 409)
            response = self.post('catalog-sync-preview',
                                 {}, 'preview')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['package_sha256'], self.package_hash)
        self.assertEqual(response.json()['models']['TbRegra']['new'], 1)
        self.assertEqual(response.json()['unsafe_deletions'], 0)
        self.assertFalse(TbRegra.objects.exists())

    def test_apply_requires_current_state_and_backup_then_replays_idempotently(self):
        with patch('home.catalog_sync_api._local_postgres', return_value=True), \
                patch('home.catalog_sync_api._package', return_value=(
                    self.fixture, self.package_hash, json.loads(self.fixture))), \
                patch('home.catalog_sync_api._protected_directory', return_value=Path('backup')), \
                patch('home.catalog_sync_api._fresh_backup', return_value=Path('backup/verified.dump')) as backup, \
                patch('home.catalog_sync_api._audit') as audit:
            preview = self.post('catalog-sync-preview',
                                {'package_sha256': self.package_hash}, 'preview')
            stale = self.post('catalog-sync',
                              {'package_sha256': self.package_hash,
                               'base_version': '0' * 64}, 'stale')
            self.assertEqual(stale.status_code, 409)
            self.assertFalse(TbRegra.objects.exists())
            body = {'package_sha256': self.package_hash,
                    'base_version': preview.json()['base_version']}
            first = self.post('catalog-sync', body, 'apply')
            self.assertEqual(first.status_code, 200, first.content)
            self.assertEqual(TbRegra.objects.get(slug='regra-catalogo').nome, 'Versao nova')
            self.assertTrue(first.json()['memory_preserved'])
            self.assertEqual(first.json()['backup_file'], 'verified.dump')
            second = self.post('catalog-sync', body, 'apply')
            self.assertEqual(second.status_code, 200)
            self.assertEqual(second.json(), first.json())
            backup.assert_called_once()
            self.assertEqual(audit.call_count, 1)
            after_preview = self.post('catalog-sync-preview', {}, 'after-preview')
            self.assertEqual(after_preview.json()['models']['TbRegra']['changed_records'], 0)
            self.assertTrue(DbAccessAudit.objects.filter(
                model_label='operation:catalog-sync', status_code=200).exists())

    def test_apply_blocks_unreviewed_deletion_and_read_scope(self):
        TbRegra.objects.create(slug='regra-antiga', nome='Preservar', categoria='core')
        with patch('home.catalog_sync_api._local_postgres', return_value=True), \
                patch('home.catalog_sync_api._package', return_value=(
                    self.fixture, self.package_hash, json.loads(self.fixture))):
            preview = self.post('catalog-sync-preview',
                                {'package_sha256': self.package_hash, 'mode': 'replace'}, 'preview')
            self.assertGreater(preview.json()['unsafe_deletions'], 0)
            denied = self.post('catalog-sync',
                               {'package_sha256': self.package_hash,
                                'mode': 'replace',
                                'base_version': preview.json()['base_version']}, 'blocked')
        self.assertEqual(denied.status_code, 409)
        self.assertTrue(TbRegra.objects.filter(slug='regra-antiga').exists())
        self.key.scopes = ['read']
        self.key.save(update_fields=['scopes'])
        denied_scope = self.post('catalog-sync',
                                 {'package_sha256': self.package_hash,
                                  'base_version': preview.json()['base_version']}, 'scope')
        self.assertEqual(denied_scope.status_code, 403)

    def test_backup_failure_prevents_merge(self):
        with patch('home.catalog_sync_api._local_postgres', return_value=True), \
                patch('home.catalog_sync_api._package', return_value=(
                    self.fixture, self.package_hash, json.loads(self.fixture))), \
                patch('home.catalog_sync_api._protected_directory', return_value=Path('backup')), \
                patch('home.catalog_sync_api._fresh_backup', side_effect=ValueError('backup failed')):
            preview = self.post('catalog-sync-preview', {}, 'preview')
            response = self.post('catalog-sync',
                                 {'package_sha256': self.package_hash,
                                  'base_version': preview.json()['base_version']}, 'backup-fails')
        self.assertEqual(response.status_code, 409)
        self.assertFalse(TbRegra.objects.exists())

    def test_postcondition_failure_rolls_back_and_returns_audited_error(self):
        def failed_merge(_text):
            TbRegra.objects.create(slug='regra-parcial', nome='Parcial', categoria='core')
            raise RuntimeError('postcondition failed')

        with patch('home.catalog_sync_api._local_postgres', return_value=True), \
                patch('home.catalog_sync_api._package', return_value=(
                    self.fixture, self.package_hash, json.loads(self.fixture))), \
                patch('home.catalog_sync_api._protected_directory', return_value=Path('backup')), \
                patch('home.catalog_sync_api._fresh_backup', return_value=Path('backup/verified.dump')), \
                patch('home.catalog_sync_api._audit'), \
                patch('home.catalog_sync_api.sincronizar_conteudo', side_effect=failed_merge):
            preview = self.post('catalog-sync-preview', {}, 'postcondition-preview')
            response = self.post('catalog-sync', {
                'package_sha256': self.package_hash,
                'base_version': preview.json()['base_version'],
            }, 'postcondition-failure')

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['error']['code'], 'catalog_sync_failed')
        self.assertFalse(TbRegra.objects.exists())
        self.assertFalse(DbAccessAudit.objects.filter(
            model_label='operation:catalog-sync', status_code=200).exists())
        self.assertTrue(DbAccessAudit.objects.filter(
            model_label='operation:catalog-sync', status_code=409).exists())

    def test_preview_reports_field_changes_without_exposing_values(self):
        TbRegra.objects.create(pk=7, slug='regra-catalogo', nome='Versao antiga',
                               categoria='core')
        with patch('home.catalog_sync_api._local_postgres', return_value=True), \
                patch('home.catalog_sync_api._package', return_value=(
                    self.fixture, self.package_hash, json.loads(self.fixture))):
            response = self.post('catalog-sync-preview', {}, 'field-diff')
        self.assertEqual(response.status_code, 200)
        diff = response.json()['models']['TbRegra']
        self.assertEqual(diff['changed_records'], 1)
        self.assertEqual(diff['changed_fields'], {'nome': 1})
        self.assertNotIn('Versao antiga', response.content.decode())

    def test_uploaded_package_change_is_rejected_before_backup(self):
        raw = self.fixture.encode()
        with patch('home.catalog_sync_api._local_postgres', return_value=True), \
                patch('home.catalog_sync_api._fresh_backup') as backup:
            preview = catalog_upload_preview_operation(raw)
            changed = raw.replace(b'Versao nova', b'Outra versao')
            with self.assertRaises(ApiProblem) as caught:
                catalog_upload_sync_operation(changed, {
                    'package_sha256': preview['package_sha256'],
                    'base_version': preview['base_version'],
                }, self.key)
        self.assertEqual(caught.exception.code, 'catalog_package_changed')
        backup.assert_not_called()
        self.assertFalse(TbRegra.objects.exists())

    def test_upsert_preserves_absent_rows_and_omitted_fields(self):
        existing = TbRegra.objects.create(pk=7, slug='regra-catalogo', nome='Antiga',
                                         categoria='core', definicao='Preservar texto')
        other = TbRegra.objects.create(slug='regra-extra', nome='Extra', categoria='core')
        rows = [{'model': 'home.tbregra', 'pk': existing.pk,
                 'fields': {'slug': existing.slug, 'nome': 'Versao nova'}}]
        raw = json.dumps(rows)
        package_hash = hashlib.sha256(raw.encode()).hexdigest()
        with patch('home.catalog_sync_api._local_postgres', return_value=True), \
                patch('home.catalog_sync_api._package', return_value=(raw, package_hash, rows)), \
                patch('home.catalog_sync_api._protected_directory', return_value=Path('backup')), \
                patch('home.catalog_sync_api._fresh_backup', return_value=Path('backup/verified.dump')), \
                patch('home.catalog_sync_api._audit'):
            preview = self.post('catalog-sync-preview', {'mode': 'upsert'}, 'upsert-preview')
            self.assertEqual(preview.status_code, 200, preview.content)
            self.assertEqual(preview.json()['unsafe_deletions'], 0)
            self.assertEqual(preview.json()['models']['TbRegra']['production_only_preserved'], 1)
            self.assertEqual(preview.json()['models']['TbRegra']['changed_fields'], {'nome': 1})
            payload = {'mode': 'upsert', 'base_version': preview.json()['base_version'],
                       'package_sha256': package_hash}
            applied = self.post('catalog-sync', payload, 'upsert-apply')
            self.assertEqual(applied.status_code, 200, applied.content)
            self.assertEqual(applied.json()['replaced'], 0)
            self.assertEqual(self.post('catalog-sync', payload, 'upsert-apply').json(), applied.json())
        existing.refresh_from_db()
        self.assertEqual(existing.nome, 'Versao nova')
        self.assertEqual(existing.definicao, 'Preservar texto')
        self.assertTrue(TbRegra.objects.filter(pk=other.pk).exists())

    def test_upsert_slug_table_preserves_omitted_archive_flag(self):
        from home.deploy_sync import sincronizar_conteudo
        option = TbOpcaojogo.objects.create(slug='archived-test', nome='Arquivada',
                                           tipo='Segredos de Caçador', arquivado=True)
        raw = json.dumps([{'model': 'home.tbopcaojogo', 'pk': option.pk,
                           'fields': {'slug': option.slug, 'nome': 'Nome novo'}}])
        from home.catalog_sync_api import _diff
        self.assertEqual(_diff(json.loads(raw), preserve_existing=True)[0]['TbOpcaojogo']['changed_fields'], {'nome': 1})
        sincronizar_conteudo(raw, preserve_existing=True)
        option.refresh_from_db()
        self.assertTrue(option.arquivado)
        self.assertEqual(option.nome, 'Nome novo')

    def test_upsert_updates_feature_without_cascade_or_loss(self):
        from django.contrib.auth import get_user_model
        from home.deploy_sync import sincronizar_conteudo
        cls = TbClasse.objects.create(nome='Classe teste', slug='class-upsert-test')
        feature = TbClassehabilidade.objects.create(id_classe=cls, nome='Feature',
            niveladquirido=3, descricao='Anterior', tags_json=['preserve'])
        other = TbClassehabilidade.objects.create(id_classe=cls, nome='Outra', niveladquirido=5)
        owner = get_user_model().objects.create_user('sync-preserved-owner')
        person = TbPersonagem.objects.create(dono=owner, nome='Preservar', nivel=3)
        raw = json.dumps([{'model': 'home.tbclassehabilidade', 'pk': feature.pk,
                           'fields': {'descricao': 'Nova'}}])
        sincronizar_conteudo(raw, preserve_existing=True)
        feature.refresh_from_db()
        self.assertEqual(feature.descricao, 'Nova')
        self.assertEqual(feature.tags_json, ['preserve'])
        self.assertEqual(feature.id_classe_id, cls.pk)
        self.assertTrue(TbClassehabilidade.objects.filter(pk=other.pk).exists())
        self.assertTrue(TbPersonagem.objects.filter(pk=person.pk, dono=owner).exists())

    def test_source_read_excludes_operational_models_and_checks_version(self):
        rule = TbRegra.objects.create(slug='source-read', nome='Consulta', categoria='core')
        denied = self.post('catalog-source-read', {'model': 'UserProfile'}, 'source-forbidden')
        self.assertEqual(denied.status_code, 400)
        page = self.post('catalog-source-read', {'model': 'TbRegra', 'limit': 1}, 'source-read')
        self.assertEqual(page.status_code, 200, page.content)
        self.assertEqual(page.json()['rows'][0]['pk'], rule.pk)
        self.assertEqual(page.json()['rows'][0]['model'], 'home.tbregra')
        rule.nome = 'Alterada'
        rule.save(update_fields=['nome'])
        stale = self.post('catalog-source-read', {'model': 'TbRegra',
            'expected_version': page.json()['version']}, 'source-stale')
        self.assertEqual(stale.status_code, 409)
        invalid = self.post('catalog-source-read', {'model': 'TbRegra', 'limit': True}, 'source-invalid-limit')
        self.assertEqual(invalid.status_code, 400)

    def test_boolean_filters_accept_json_spelling_and_reject_invalid_values(self):
        TbBestiario.objects.create(slug='boolean-official', nome='Oficial', comunidade=False)
        TbBestiario.objects.create(slug='boolean-community', nome='Comunidade', comunidade=True)
        for value, expected in [('false', 'boolean-official'), ('true', 'boolean-community')]:
            response = self.client.get('/api/db/v1/bestiario/',
                {'fields': 'id_criatura,slug', 'filter[comunidade]': value}, secure=True,
                HTTP_AUTHORIZATION='Bearer ' + self.secret)
            self.assertEqual(response.status_code, 200, response.content)
            self.assertEqual([row['slug'] for row in response.json()['items']], [expected])
        invalid = self.client.get('/api/db/v1/bestiario/',
            {'filter[comunidade]': 'not-a-boolean'}, secure=True,
            HTTP_AUTHORIZATION='Bearer ' + self.secret)
        self.assertEqual(invalid.status_code, 400)

    def test_upsert_rejects_community_collision_and_preserves_official_extras(self):
        from home.deploy_sync import sincronizar_conteudo
        from django.contrib.auth import get_user_model
        author = get_user_model().objects.create_user('creature-author')
        community = TbBestiario.objects.create(slug='community-source', nome='Comunidade',
                                               comunidade=True, autor=author)
        official = TbBestiario.objects.create(slug='official-extra', nome='Oficial extra')
        raw = serializers.serialize('json', [TbBestiario(slug=community.slug, nome='Nao sobrescrever')])
        with self.assertRaises(ValueError):
            sincronizar_conteudo(raw, preserve_existing=True)
        self.assertTrue(TbBestiario.objects.filter(pk=official.pk).exists())
        page = self.post('catalog-source-read', {'model': 'TbBestiario', 'limit': 100}, 'source-official')
        self.assertEqual(page.status_code, 200, page.content)
        slugs = {row['fields']['slug'] for row in page.json()['rows']}
        self.assertNotIn(community.slug, slugs)
        self.assertIn(official.slug, slugs)


if ISOLATED:
    import unittest
    from django.apps import apps
    from django.db import connection
    from home import test_deploy_sync
    with connection.schema_editor() as editor:
        for model in apps.get_models():
            if model._meta.managed and not model._meta.proxy:
                editor.create_model(model)
    # Exercise transactions/rollback, not PostgreSQL advisory-lock implementation.
    connection.connection.create_function('pg_advisory_xact_lock', 1, lambda _key: 0)
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(CatalogSyncApiTests)
    suite.addTests(unittest.defaultTestLoader.loadTestsFromModule(test_deploy_sync))
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    sys.exit(0 if result.wasSuccessful() else 1)
