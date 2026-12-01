from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from research.pio_cfr.upi import UpiError, UpiSession, export_preflop, parse_node, parse_children, parse_vectors


FAKE = r'''
import sys,time
marker='END'
for line in sys.stdin:
    command=line.strip()
    if command.startswith('set_end_string '):
        marker=command.split()[1]
        print('set_end_string ok!')
    elif command=='echo':print('transport fixture')
    elif command=='fail':print('ERROR: fixture failure')
    elif command=='die':sys.exit(0)
    elif command=='hang':time.sleep(2)
    elif command=='exit':sys.exit(0)
    print(marker,flush=True)
'''


class UpiTests(unittest.TestCase):
    def session(self, **kwargs):
        return UpiSession([sys.executable, '-u', '-c', FAKE], **kwargs)

    def test_delimiters_and_error_do_not_desynchronize_transport(self):
        with self.session() as session:
            self.assertEqual(session.request('echo'), 'transport fixture')
            with self.assertRaisesRegex(UpiError, 'fixture failure'):
                session.request('fail')
            self.assertEqual(session.request('echo'), 'transport fixture')
            with self.assertRaises(ValueError):
                session.request('echo\nexit')

    def test_engine_exit_fails_promptly(self):
        with self.session() as session:
            with self.assertRaisesRegex(UpiError, 'exited'):
                session.request('die')

    def test_timeout_is_bounded(self):
        with self.session(timeout=.5) as session:
            with self.assertRaisesRegex(UpiError, 'timed out'):
                session.request('hang')
            with self.assertRaisesRegex(UpiError, 'unusable'):
                session.request('echo')

    def test_free_engine_never_receives_load_command(self):
        class Free:
            def __init__(self):self.commands=[]
            def request(self, command):
                self.commands.append(command)
                if command=='show_version':return 'PioSOLVER-free3.12.2.1'
                raise AssertionError(command)
        with tempfile.TemporaryDirectory() as directory:
            source=Path(directory)/'tree.cfr';source.write_bytes(b'fixture only')
            session=Free();result=export_preflop(session,source)
            self.assertEqual(result['status'],'unavailable-free-engine')
            self.assertFalse(result['loadTreeAttempted'])
            self.assertEqual(session.commands,['show_version'])

    def test_preflop_empty_board_and_children_are_preserved(self):
        raw='r:0\nIP_DEC\n\n10 5 0\n2 children\nflags:'
        node=parse_node(raw)
        self.assertEqual(node['board'],[])
        self.assertEqual(node['potRaw'],[10,5,0])
        children=parse_children('child 0:\n'+raw+'\nchild 1:\n'+raw.replace('r:0','r:1'))
        self.assertEqual([c['id'] for c in children],['r:0','r:1'])

    def test_numeric_version_uses_free_startup_banner(self):
        class Free:
            transcript=[dict(raw='PioSOLVER-free 3.12.2.1\nset_end_string ok!')]
            def request(self, command):
                if command=='show_version':return '3.12.2.1'
                raise AssertionError('Free must not receive '+command)
        with tempfile.TemporaryDirectory() as directory:
            source=Path(directory)/'tree.cfr';source.write_bytes(b'fixture only')
            result=export_preflop(Free(),source)
            self.assertFalse(result['loadTreeAttempted'])
            self.assertEqual(result['status'],'unavailable-free-engine')

    def test_truncated_and_nonfinite_strategy_are_rejected(self):
        with self.assertRaises(UpiError):parse_vectors('0.5 0.5',1)
        with self.assertRaises(UpiError):parse_vectors(' '.join(['nan']*1326),1)
        self.assertEqual(len(parse_vectors(' '.join(['0.5']*1326),1)[0]),1326)


if __name__=='__main__':unittest.main()
