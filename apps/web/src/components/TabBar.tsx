import { NavLink } from 'react-router';
import { Icon, type IconName } from './Icon';

const tabs: { to: string; label: string; icon: IconName; testid: string }[] = [
  { to: '/', label: 'Brew', icon: 'brew', testid: 'tab-brew' },
  { to: '/beans', label: 'Beans', icon: 'beans', testid: 'tab-beans' },
  { to: '/machines', label: 'Machines', icon: 'machines', testid: 'tab-machines' },
  { to: '/history', label: 'History', icon: 'history', testid: 'tab-history' },
];

export function TabBar() {
  return (
    <nav className="tabbar" aria-label="Main">
      <ul>
        {tabs.map((t) => (
          <li key={t.to}>
            <NavLink to={t.to} end={t.to === '/'} className="tabbar__link" data-testid={t.testid}>
              <Icon name={t.icon} />
              <span>{t.label}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
