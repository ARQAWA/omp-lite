# Тесты модулей продукта

Организация зеркальна продуктовым модулям: `dev/tests/harness/<module-name>/` проверяет `src/modules/<module-name>/`. Правила модулей: [src/modules/README.md](../../../src/modules/README.md).

Одно правило продукта, один тест: [манифест тестирования](../../../src/modules/rqw-skills/skills/test-principles/SKILL.md). Тесты вправе импортировать проверяемые модули, но сами остаются вне устанавливаемого дерева.

Раннер: `bun test dev/tests/harness`. Каталог теста создаётся вместе с модулем. Профили агентов-разработчиков находятся отдельно в [dev/agents/](../../agents/README.md).
