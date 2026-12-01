import test from 'node:test';
import assert from 'node:assert/strict';

import { splitSections } from '../public/assets/js/parser/tokenize.js';
import { parseFile } from '../public/assets/js/parser/parse.js';
import { SecretVault } from '../public/assets/js/parser/secrets.js';
import { buildEnvironment } from '../public/assets/js/parser/build.js';
import { buildComparison } from '../public/assets/js/parser/compare.js';
import { DEMO_ENVIRONMENTS } from '../public/assets/js/demo.js';

const BASE = `<HEADER>\tTEST_CONFIG

<SERVER>
\tdefaulthostname=portal.example.com
\trepo=stable
\tcontrolpassword=demo-control-secret
</SERVER>

<VIRTUAL_HOSTS>
\t0\tportal.example.com\tPortal
\t1\tapi.example.com\tAPI
</VIRTUAL_HOSTS>

<RESOURCE_LIST>
{
  "resourceMap": [
    {
      "portal": {
        "boolAttribs": {"ALLOW_WEBSOCKETS": true},
        "intAttribs": {"SERVER_TYPE": 1},
        "stringAttribs": {
          "RESOURCE_NAME": "portal",
          "TYPE": "https",
          "FORCE_INTERNAL_AUTH_PWD": "demo-resource-secret",
          "PASSWORD": "demo-unknown-secret",
          "clientSecret": "demo-camel-secret",
          "api_key": "demo-snake-secret",
          "access-token": "demo-kebab-secret",
          "private.key": "demo-dot-secret",
          "token_list": ["demo-array-secret"]
        },
        "listAttribs": {
          "ADDRESS_LIST": ["192.0.2.10"],
          "PORT_LIST": ["443"]
        }
      }
    },
    {
      "api": {
        "boolAttribs": {"ALLOW_WEBSOCKETS": false},
        "intAttribs": {"SERVER_TYPE": 1},
        "stringAttribs": {"RESOURCE_NAME": "api", "TYPE": "https"},
        "listAttribs": {
          "ADDRESS_LIST": ["192.0.2.20"],
          "PORT_LIST": ["443"]
        }
      }
    }
  ]
}
</RESOURCE_LIST>

<HOST>
\tportal\thttps\tportal.example.com\t443
\tapi\thttps\tapi.example.com\t443
</HOST>

<ACL>
\tportal\t*\twebtoken\thigh\t/\tfalse - -
</ACL>

<ACCESS_CONTROL_LIST>
{
  "access_control_list": [
    {
      "portal": {
        "resource_type": "web",
        "local_service": "/",
        "rules": [
          {
            "group": "*",
            "auth": "smstoken",
            "client_secret": "demo-acl-secret",
            "api_key": "demo-acl-snake-secret",
            "encryption": "high",
            "ipadress": "*",
            "time": null,
            "path": "/",
            "sso": false,
            "deny": false,
            "disabled": false,
            "behaviormetry": "any"
          }
        ]
      }
    }
  ]
}
</ACCESS_CONTROL_LIST>

<MENU>
\t/portal\tportal\t-\t-\t-\t-\t"Portal"\t-\tfalse\t-\tfalse\tfalse\t1\tPortal\t-\t-
</MENU>

<CACHE_CONTROL>
\tportal\t/\tcache
</CACHE_CONTROL>

<HOST_ESIGN>
\tportal\t-\t-\t-\t15\tnone\tfalse\t-\thttp\t-\t-\tV1_0\t45\tfalse\tfalse
</HOST_ESIGN>

<VH_SELECT_RESOURCES>
{"portal": 0, "api": 1}
</VH_SELECT_RESOURCES>

<FUTURE_SECTION>
\tfeature=true
</FUTURE_SECTION>
`;

const API_RESOURCE_BLOCK = `    {
      "api": {
        "boolAttribs": {"ALLOW_WEBSOCKETS": false},
        "intAttribs": {"SERVER_TYPE": 1},
        "stringAttribs": {"RESOURCE_NAME": "api", "TYPE": "https"},
        "listAttribs": {
          "ADDRESS_LIST": ["192.0.2.20"],
          "PORT_LIST": ["443"]
        }
      }
    }`;

const QA = BASE
  .replace(`,\n${API_RESOURCE_BLOCK}`, '')
  .replace('defaulthostname=portal.example.com', 'defaulthostname=qa.portal.example.com')
  .replace('repo=stable', 'repo=testing')
  .replace('"PORT_LIST": ["443"]', '"PORT_LIST": ["8443"]')
  .replace('\tapi\thttps\tapi.example.com\t443\n', '')
  .replace('\tportal\t*\twebtoken\thigh\t/\tfalse - -\n', '\tportal\t*\tsmstoken\thigh\t/\tfalse - -\n')
  .replace('"portal": 0, "api": 1', '"portal": 0')
  .replace('"auth": "smstoken"', '"auth": "webtoken"')
  .replace('<FUTURE_SECTION>\n\tfeature=true\n</FUTURE_SECTION>\n', '');

test('splitSections handles the header marker and comments', () => {
  const result = splitSections(BASE, 'test.conf');
  assert.equal(result.errors.length, 0);
  assert.equal(result.sections[0].name, 'HEADER');
  assert.equal(result.sections[0].headerValue, 'TEST_CONFIG');
  assert.ok(result.sections.some((section) => section.name === 'RESOURCE_LIST'));
  assert.ok(result.sections.find((section) => section.name === 'FUTURE_SECTION').suffix === null);
});

test('parseFile parses properties, JSON, tables and redacts secrets', () => {
  const parsed = parseFile({ fileName: 'test.conf', text: BASE }, new SecretVault());
  assert.equal(parsed.errors.length, 0);
  assert.ok(parsed.unknownSections.includes('FUTURE_SECTION'));

  const server = parsed.sections.find((section) => section.name === 'SERVER');
  assert.equal(server.value.defaulthostname, 'portal.example.com');
  assert.equal(server.value.controlpassword.__secret, true);
  const serialized = JSON.stringify(parsed);
  for (const secret of [
    'demo-control-secret', 'demo-resource-secret', 'demo-unknown-secret',
    'demo-camel-secret', 'demo-acl-secret', 'demo-snake-secret',
    'demo-kebab-secret', 'demo-dot-secret', 'demo-array-secret',
    'demo-acl-snake-secret',
  ]) {
    assert.equal(serialized.includes(secret), false, `secret leaked: ${secret}`);
  }

  const resourceList = parsed.sections.find((section) => section.name === 'RESOURCE_LIST');
  assert.equal(resourceList.value.resourceMap.length, 2);

  const acl = parsed.sections.find((section) => section.name === 'ACL');
  assert.equal(acl.value[0].resource, 'portal');
  assert.equal(acl.value[0].sso, 'false - -');
});

test('invalid JSON errors never echo configuration content', () => {
  const malformed = `<RESOURCE_LIST>
{"resourceMap":[{"portal":{"stringAttribs":{"PASSWORD":"demo-error-secret"}}}]
</RESOURCE_LIST>`;
  const parsed = parseFile({ fileName: 'bad.conf', text: malformed }, new SecretVault());
  assert.equal(parsed.errors.length, 1);
  assert.equal(parsed.errors[0].message, 'Invalid JSON in section <RESOURCE_LIST>');
  assert.equal(JSON.stringify(parsed).includes('demo-error-secret'), false);
});

test('buildEnvironment assembles resource profiles and ACL records', () => {
  const environment = buildEnvironment(
    { id: 1, name: 'Production' },
    [{ fileName: 'test.conf', text: BASE }],
    new SecretVault(),
  );

  assert.equal(environment.resources.length, 2);
  const portal = environment.resources.find((resource) => resource.name === 'portal');
  assert.equal(portal.vhName, 'Portal');
  assert.equal(portal.type, 'https');
  assert.equal(portal.counts.aclLegacy, 1);
  assert.equal(portal.counts.aclDetailed, 1);
  assert.equal(portal.counts.aclTotal, 2);
  assert.equal(portal.aclRules[0].localService, '/');
  assert.equal(portal.aclRules[0].resourceType, 'web');
  assert.equal(portal.aclRules[0].extra.client_secret, '[redacted]');
  assert.equal(portal.aclRules[0].extra.api_key, '[redacted]');
  assert.equal(portal.resourceList.stringAttribs.PASSWORD.__secret, true);
  assert.equal(portal.resourceList.stringAttribs.clientSecret.__secret, true);
  assert.equal(portal.resourceList.stringAttribs.api_key.__secret, true);
  assert.equal(portal.resourceList.stringAttribs['access-token'].__secret, true);
  assert.equal(portal.resourceList.stringAttribs['private.key'].__secret, true);
  assert.equal(portal.resourceList.stringAttribs.token_list.__secret, true);
  assert.equal(environment.aclRecords.length, 2);
  assert.equal(environment.nodeCount, 0);
  assert.ok(environment.unknownSections.includes('FUTURE_SECTION'));
});

test('buildComparison detects differences, missing resources and schema drift', () => {
  const vault = new SecretVault();
  const production = buildEnvironment(
    { id: 1, name: 'Production' },
    [{ fileName: 'prod.conf', text: BASE }],
    vault,
  );
  const qa = buildEnvironment(
    { id: 2, name: 'QA' },
    [{ fileName: 'qa.conf', text: QA }],
    vault,
  );

  const result = buildComparison([production, qa], { emptyAsAbsent: true });
  assert.equal(result.stats.environments, 2);
  assert.equal(result.stats.resources, 2);
  assert.equal(result.stats.missing, 1);
  assert.equal(result.stats.different, 1);

  const portal = result.resources.find((resource) => resource.name === 'portal');
  assert.equal(portal.status, 'different');
  const portRow = portal.rows.find((row) => row.path === 'RESOURCE_LIST.listAttribs.PORT_LIST');
  assert.equal(portRow.status, 'different');

  const api = result.resources.find((resource) => resource.name === 'api');
  assert.equal(api.status, 'missing');

  assert.ok(result.schema.driftCount >= 1);
  assert.ok(result.schema.unknownSections.includes('FUTURE_SECTION'));
  assert.ok(result.aclRules.length >= 3);
});

test('global field exclusions apply to every resource and remove matching differences', () => {
  const resourceBlock = (port) => `<RESOURCE_LIST>
{"resourceMap":[
  {"portal":{"listAttribs":{"ADDRESS_LIST":["192.0.2.10"],"PORT_LIST":["${port}"]}}},
  {"api":{"listAttribs":{"ADDRESS_LIST":["192.0.2.20"],"PORT_LIST":["${port}"]}}}
]}
</RESOURCE_LIST>`;
  const left = buildEnvironment(
    { id: 1, name: 'Left' },
    [{ fileName: 'left.conf', text: resourceBlock('443') }],
    new SecretVault(),
  );
  const right = buildEnvironment(
    { id: 2, name: 'Right' },
    [{ fileName: 'right.conf', text: resourceBlock('8443') }],
    new SecretVault(),
  );

  const baseline = buildComparison([left, right], { emptyAsAbsent: true });
  assert.equal(baseline.stats.different, 2);

  const filtered = buildComparison([left, right], {
    emptyAsAbsent: true,
    ignoredFields: ['RESOURCE_LIST.listAttribs.PORT_LIST'],
  });
  assert.equal(filtered.stats.different, 0);
  assert.equal(filtered.stats.same, 2);
  assert.equal(filtered.stats.ignoredFields, 1);
  assert.equal(filtered.settings.ignoredFields[0], 'RESOURCE_LIST.listAttribs.PORT_LIST');

  for (const resource of filtered.resources) {
    const row = resource.rows.find((item) => item.path === 'RESOURCE_LIST.listAttribs.PORT_LIST');
    assert.equal(row.ignored, true);
    assert.equal(row.status, 'different');
    assert.equal(resource.diffCount, 0);
    assert.equal(resource.status, 'same');
    assert.equal(resource.ignoredCount, 1);
  }
});

test('the bundled demo parses, compares and keeps its secret marker redacted', () => {
  const vault = new SecretVault();
  const environments = DEMO_ENVIRONMENTS.map((environment, index) => buildEnvironment(
    { id: index + 1, name: environment.name },
    environment.files.map((file) => ({ fileName: file.name, text: file.text })),
    vault,
  ));

  const result = buildComparison(environments, { emptyAsAbsent: true });
  assert.equal(result.stats.environments, 2);
  assert.ok(result.stats.resources >= 3);
  assert.ok(result.stats.different >= 1);
  assert.ok(result.stats.missing >= 1);
  assert.ok(result.stats.aclRules >= 4);
  assert.ok(result.schema.unknownSections.includes('FUTURE_SECTION'));
  assert.equal(JSON.stringify(result).includes('demo-only-not-a-real-secret'), false);
});

test('a single environment is enough for ACL browsing and export', () => {
  const environment = buildEnvironment(
    { id: 1, name: 'Single file' },
    DEMO_ENVIRONMENTS[0].files.map((file) => ({ fileName: file.name, text: file.text })),
    new SecretVault(),
  );
  const result = buildComparison([environment], { emptyAsAbsent: true });

  assert.equal(result.stats.environments, 1);
  assert.equal(result.stats.resources, 3);
  assert.equal(result.stats.different, 0);
  assert.equal(result.stats.missing, 0);
  assert.equal(result.stats.aclRules, 4);
  assert.equal(result.resources.every((resource) => resource.status === 'same'), true);
});

test('multiple files per environment merge by resource name', () => {
  const first = `<RESOURCE_LIST>
{"resourceMap":[{"portal":{"stringAttribs":{"RESOURCE_NAME":"portal","TYPE":"https"}}}]}
</RESOURCE_LIST>`;
  const second = `<HOST>
\tportal\thttps\tportal.example.com\t443
</HOST>
<ACL>
\tportal\t*\twebtoken\thigh\t/\tfalse - -
</ACL>`;

  const environment = buildEnvironment(
    { id: 1, name: 'Merged' },
    [
      { fileName: 'resources.conf', text: first },
      { fileName: 'acl.conf', text: second },
    ],
    new SecretVault(),
  );

  assert.equal(environment.resources.length, 1);
  const portal = environment.resources[0];
  assert.equal(portal.name, 'portal');
  assert.equal(portal.host.serverId, 'portal.example.com');
  assert.equal(portal.counts.aclLegacy, 1);
  assert.equal(portal.counts.aclTotal, 1);
});

test('buildComparison treats empty and absent as equal when requested', () => {
  const left = buildEnvironment(
    { id: 1, name: 'Left' },
    [{
      fileName: 'left.conf',
      text: `<RESOURCE_LIST>\n{"resourceMap":[{"portal":{"stringAttribs":{"TYPE":"https","EMPTY":""}}}]}\n</RESOURCE_LIST>`,
    }],
    new SecretVault(),
  );
  const right = buildEnvironment(
    { id: 2, name: 'Right' },
    [{
      fileName: 'right.conf',
      text: `<RESOURCE_LIST>\n{"resourceMap":[{"portal":{"stringAttribs":{"TYPE":"https"}}}]}\n</RESOURCE_LIST>`,
    }],
    new SecretVault(),
  );

  const equalResult = buildComparison([left, right], { emptyAsAbsent: true });
  const differentResult = buildComparison([left, right], { emptyAsAbsent: false });
  const equalPortal = equalResult.resources.find((resource) => resource.name === 'portal');
  const differentPortal = differentResult.resources.find((resource) => resource.name === 'portal');
  assert.equal(equalPortal.rows.some((row) => row.path.endsWith('.EMPTY')), false);
  assert.equal(differentPortal.rows.some((row) => row.path.endsWith('.EMPTY')), true);
});

const CREDENTIAL_CONFIG = `<HEADER>\tTEST_CONFIG

<SERVER>
\tdefaulthostname=portal.example.com
\trepo=https://svc:repo-secret@git.example.com/repo.git
</SERVER>

<VIRTUAL_HOSTS>
\t0\tportal.example.com\tPortal
\t1\tapi.example.com\tAPI
</VIRTUAL_HOSTS>

<RESOURCE_LIST>
{
  "resourceMap": [
    {
      "api-token": {
        "boolAttribs": {"ALLOW_WEBSOCKETS": true},
        "stringAttribs": {
          "RESOURCE_NAME": "api-token",
          "TYPE": "https",
          "BACKEND_URL": "https://svc:backend-secret@backend.example.com",
          "AUTH_HEADER": "Authorization: Bearer auth-header-secret",
          "PRIVATE_KEY": "-----BEGIN PRIVATE KEY-----\\nMIIB-private-key-body\\n-----END PRIVATE KEY-----"
        },
        "listAttribs": {
          "ADDRESS_LIST": ["192.0.2.10"],
          "PORT_LIST": ["443"]
        }
      }
    },
    {
      "password-vault": {
        "stringAttribs": {"RESOURCE_NAME": "password-vault", "TYPE": "https"},
        "listAttribs": {
          "ADDRESS_LIST": ["192.0.2.20"],
          "PORT_LIST": ["443"]
        }
      }
    }
  ]
}
</RESOURCE_LIST>

<ACCESS_CONTROL_LIST>
{
  "access_control_list": [
    {
      "api-token": {
        "resource_type": "web",
        "local_service": "/",
        "rules": [
          {
            "group": "*",
            "auth": "webtoken",
            "encryption": "high",
            "ipadress": "*",
            "time": null,
            "path": "/",
            "sso": false,
            "deny": false,
            "disabled": false,
            "behaviormetry": "any",
            "headers": "Authorization: Bearer rule-header-secret",
            "url": "https://svc:rule-url-secret@api.example.com"
          }
        ]
      }
    },
    {
      "password-vault": {
        "resource_type": "web",
        "local_service": "/",
        "rules": [
          {
            "group": "*",
            "auth": "webtoken",
            "encryption": "high",
            "ipadress": "*",
            "time": null,
            "path": "/",
            "sso": false,
            "deny": false,
            "disabled": false,
            "behaviormetry": "any"
          }
        ]
      }
    }
  ]
}
</ACCESS_CONTROL_LIST>

<VH_SELECT_RESOURCES>
{"api-token": 0, "password-vault": 1}
</VH_SELECT_RESOURCES>
`;

const CREDENTIAL_SECRETS = [
  'repo-secret', 'backend-secret', 'auth-header-secret',
  'private-key-body', 'rule-header-secret', 'rule-url-secret',
];

test('value-level detection redacts credentials under innocuous keys and prose fields', () => {
  const parsed = parseFile({ fileName: 'credentials.conf', text: CREDENTIAL_CONFIG }, new SecretVault());
  assert.equal(parsed.errors.length, 0);
  const serialized = JSON.stringify(parsed);
  for (const secret of CREDENTIAL_SECRETS) {
    assert.equal(serialized.includes(secret), false, `secret leaked: ${secret}`);
  }

  const server = parsed.sections.find((section) => section.name === 'SERVER');
  assert.equal(server.value.repo.__secret, true);

  const resourceList = parsed.sections.find((section) => section.name === 'RESOURCE_LIST');
  const attributes = resourceList.value.resourceMap[0]['api-token'];
  assert.equal(attributes.stringAttribs.TYPE, 'https');
  assert.equal(attributes.stringAttribs.BACKEND_URL.__secret, true);
  assert.equal(attributes.stringAttribs.AUTH_HEADER.__secret, true);
  assert.equal(attributes.stringAttribs.PRIVATE_KEY.__secret, true);

  const acl = parsed.sections.find((section) => section.name === 'ACCESS_CONTROL_LIST');
  const rule = acl.value.access_control_list[0]['api-token'].rules[0];
  assert.equal(rule.headers.__secret, true);
  assert.equal(rule.url.__secret, true);
});

test('resource names that look secret keep settings, ACL rules and comparisons', () => {
  const vault = new SecretVault();
  const left = buildEnvironment(
    { id: 1, name: 'Left' },
    [{ fileName: 'left.conf', text: CREDENTIAL_CONFIG }],
    vault,
  );
  const right = buildEnvironment(
    { id: 2, name: 'Right' },
    [{
      fileName: 'right.conf',
      text: CREDENTIAL_CONFIG
        .replace('backend-secret', 'other-backend-secret')
        .replace('rule-url-secret', 'other-rule-url-secret'),
    }],
    vault,
  );

  const apiToken = left.resources.find((resource) => resource.name === 'api-token');
  assert.ok(apiToken, 'api-token resource is preserved');
  assert.equal(apiToken.resourceList.stringAttribs.TYPE, 'https');
  assert.equal(apiToken.counts.aclDetailed, 1);
  assert.equal(apiToken.aclRules[0].extra.headers, '[redacted]');
  assert.equal(apiToken.aclRules[0].extra.url, '[redacted]');

  const vaultResource = left.resources.find((resource) => resource.name === 'password-vault');
  assert.ok(vaultResource, 'password-vault resource is preserved');
  assert.equal(vaultResource.resourceList.stringAttribs.TYPE, 'https');
  assert.equal(vaultResource.counts.aclDetailed, 1);

  const result = buildComparison([left, right], { emptyAsAbsent: true });
  const apiResult = result.resources.find((resource) => resource.name === 'api-token');
  const backendRow = apiResult.rows.find((row) => row.path === 'RESOURCE_LIST.stringAttribs.BACKEND_URL');
  assert.equal(backendRow.isSecret, true);
  assert.equal(backendRow.status, 'different');

  const serialized = JSON.stringify(result);
  for (const secret of [...CREDENTIAL_SECRETS, 'other-backend-secret', 'other-rule-url-secret']) {
    assert.equal(serialized.includes(secret), false, `secret leaked: ${secret}`);
  }
});
